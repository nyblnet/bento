// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The editing canvas: renders the current slide at fit-to-window scale and
// wires Moveable (drag/resize/rotate/snap) + Selecto (click & rubber-band
// selection) + contenteditable text editing on top of it.

import Moveable from 'moveable'
import Selecto from 'selecto'
import type { Store } from '../store'
import { shownName } from '../../../kernel/src/ui/vouchstate.ts'
import { t } from '../i18n'
import { defaultShape, internAsset, ratioLocked, readableInk, uid, type BentoDoc, type ShapeElement, type SlideElement, type TableCell, TableElement, type TextElement } from '../model'
import { estimatedFrames, fencedElements, splitFences, toggleCodeOnSelection, type FencePart, type PartFrame } from './codefence'
import { cssColor, renderSlide, sanitizeHtml, slideBackground, type FieldContext } from '../render'
import { autoformatAtCaret, autolinkAtCaret, clearAutoformat, markdownToHtml, stripMarkerEscapes, undoAutoformat } from './markdown'
import { enterInEmptyNested } from './typedlist'
import { inList, shiftList, shiftListHtml, undoIndent } from './listindent'
import { bulletsToLists } from './bullets'
import { autofitActive } from '../autofit'
import { previewAutofit } from './autofit'
import { clipboardToHtml } from './paste'
import { freshGroups } from './clipboard'
import { adoptComponents } from '../components'
import { execFormat, hideFormatBar, syncFormatBar } from './richtext'
import { PathEditor } from './patheditor'
import { LineEditor, isLineLike, setLineEndpoints, setPathAnchors, boxAnchors, nearestAnchor, boxContains } from './lineedit'
import { CropEditor } from './cropedit'
import { BezierEditor, isCurve } from './beziereditor'
import { serializeBezier, type BezNode } from './bezier'
import { simplifyPoints } from './patheditor'

const SVG_NS = 'http://www.w3.org/2000/svg'
type DrawKind = 'line' | 'path' | 'connector' | 'curve-connector' | 'free' | 'poly' | 'pen'
import { CommentsUI } from './comments'
import { StepBadges } from './stepbadges'
import type { Peer } from '../sync/session'
import { isMacOS } from '../screens'
import { aabb, fmt, measureBoxes, union, type Box } from './measure-geom'
import { drawFrameOverlay } from './frameoverlay'
import { canAccept, flagged, frameChildren, isFrame, layoutSlide, moveInFrame, moveIntoFrame, roomIn, withDescendants } from '../layout'
import { drawGradientOverlay } from './gradientoverlay'
import { TransformHud, hudNum, mountModHint } from './hud'
import { applyMorphPreview, morphGhost } from './morph'
import { modalOpen } from './keyowner'
import { leftOut, mergeHeld, openAt, OpenTable, typedIn, type Open } from '../openplaces'
import { grid } from '../ownplaces'
import { tell } from './openfield'

/** How far a finger may travel and still count as a tap rather than a drag.
 *  10px matches what a thumb does on glass while trying to hold still. */
const TAP_SLOP = 10
/** …and how long it may rest. Past this it is a press, not a tap. */
const TAP_HOLD_MS = 700
/** How far a mouse press may travel and still be a click: a ⌘-click (select
 *  exact) rather than a ⌘-drag (duplicate). One number for both, so the two
 *  gestures cannot both claim — or both refuse — the same press. */
const CLICK_SLOP = 3
/** Floating controls inside the scroller: a press there is never aimed at the
 *  slide, so neither a marquee nor a ⌘-click starts from one. */
const FLOATING_CONTROLS = '.ed-present-fabs, .ed-zoombar, .ed-panel-toggle, .ed-resizer'

/** The title on an unrendered formula (render.ts mathHint): what went wrong,
 *  translated at call time — `\\foo` is shown as typed. */
const mathHintTitle = (what: string) =>
  t('Not rendered: {what}', { what: what === 'spaces' ? t('no space just inside the $ signs') : what })

/** The text of an open box as it goes into the deck: without the zero-width caret spacers autoformat leaves behind. Typed "- " bullets
 *  are glyphs while you type (markdown.ts says why); once the edit ends they become real list items, so a long bullet wraps under its
 *  text rather than under the glyph (#502, editor/bullets.ts) */
const readInner = (inner: HTMLElement): string => bulletsToLists(readCell(inner))
const readCell = (inner: HTMLElement): string => sanitizeHtml(stripMarkerEscapes(inner.innerHTML.replace(/\u200B/g, '')))
/** A place that is open, as it was when it was opened (or last there): what the others do to it meanwhile is not in what is typed
 *  (openplaces.ts). `text`: how it read then, as `readInner` reads it; `said`: what the deck had */
interface OpenEdit { doc: string; was: Open; type: string; text: string; said: string; table?: OpenTable; cell?: [row: string, column: string] }

export class SlideCanvas {
  private stage: HTMLElement
  private scaleHost: HTMLElement
  private scroller: HTMLElement
  private surface: HTMLElement | null = null
  private moveable: Moveable
  private selecto: Selecto
  private scale = 1
  private fitScale = 1
  /** user zoom, multiplier on the fitted scale (1 = fit to window) */
  private zoom = 1
  /** a two-finger pinch owns the scroller: the Moveable gesture lock below has
   *  to stand down for it, or every scroll the zoom makes is snapped back. */
  private pinching = false
  private zoomLabel: HTMLElement | null = null
  /** Ghost Cut (⇧⌘X): elements waiting for ⌘V to move them — faded by CSS
   *  (.bento-el-ghost-cut) and never selectable. Set through setGhost. */
  ghost: { slideId: string; ids: string[] } | null = null
  private lastPointer: { x: number; y: number } | null = null
  private editing: HTMLElement | null = null
  /** The listeners of the CURRENT inline edit (text box or table cell), so
   *  they die with it. Without this a node that was edited, committed with
   *  no change (no re-render, same node) and edited again carried one more
   *  keydown/input/paste listener each time — Tab through a table's cells,
   *  then paste into one, and the paste landed N times over. */
  private editListeners: AbortController | null = null
  /** Slide identity captured when an inline edit begins. Element ids may be
   *  shared across duplicated slides, so resolving through store.slide at
   *  commit time can write into the wrong slide after navigation or a remote
   *  deletion. */
  private editingSlideId: string | null = null
  /** startTextEdit swapped the rendered form for raw source (a field or a
   *  formula), so commit must re-render even if the text is unchanged. */
  private editingShowedRaw = false
  /** The selection is still the select-all that entering the box made. */
  private editAutoSelected = false
  /** when editing a table cell, which cell (else null → text element edit) */
  private editingCell: { r: number; c: number } | null = null
  private open: OpenEdit | null = null
  /** tears down the selection watcher that drives the formatting bar */
  private stopSelectionWatch: (() => void) | null = null
  /** a repaint arrived (e.g. a remote collab op) while an inline edit was in
   *  progress and was deferred so it wouldn't tear the edited node out from
   *  under the caret; flushed when the edit commits. */
  private pendingRender = false
  /** space is down and the canvas is armed to pan (see the keydown handler) */
  private spaceHeld = false
  /** a pan drag is in flight — keeps the grabbing cursor through a space release */
  private panning = false
  private pathEditor!: PathEditor
  private lineEditor!: LineEditor
  private cropEditor!: CropEditor
  private bezierEditor!: BezierEditor
  private drawOverlay: HTMLElement | null = null
  /** the armed tool's own keys (the pen's Enter, Esc, Backspace), removed with it */
  private drawKeys: ((ev: KeyboardEvent) => void) | null = null
  private comments!: CommentsUI
  private stepBadges!: StepBadges

  constructor(
    private wrap: HTMLElement,
    private store: Store,
    /** the editor build this canvas belongs to: its global listeners end with it */
    signal?: AbortSignal,
  ) {
    this.hud = new TransformHud(signal)
    this.scroller = document.createElement('div')
    this.scroller.className = 'ed-scroll'
    this.stage = document.createElement('div')
    this.stage.className = 'ed-stage'
    // A link in text (<a href>, from [caption](url)) is content here, not a
    // control: a click selects and edits like any other text, and never
    // navigates the editor away. Links open only from the show (present.ts).
    this.stage.addEventListener('click', (ev) => {
      if ((ev.target as HTMLElement).closest('a[href]')) ev.preventDefault()
    }, true)
    this.scaleHost = document.createElement('div')
    this.scaleHost.className = 'ed-stage-scale'
    this.stage.appendChild(this.scaleHost)
    this.scroller.appendChild(this.stage)
    wrap.appendChild(this.scroller)
    mountModHint(wrap, this.scroller, () => this.store.selection.length, signal)
    this.buildZoomBar()
    // pinch / ctrl+wheel zooms like every design tool
    this.scroller.addEventListener('wheel', (ev) => {
      if (ev.ctrlKey || ev.metaKey) {
        ev.preventDefault()
        this.setZoom(this.zoom * (ev.deltaY < 0 ? 1.12 : 1 / 1.12))
        return
      }
      // plain wheel → walk slides, but only when the slide can't be panned (it
      // fits, i.e. not zoomed to overflow) and nothing is being edited. A distance
      // threshold + cooldown makes one trackpad swipe advance exactly one slide.
      if (!this.onSlideNav || this.editing || this.editingCell || this.isPathEditing) return
      const s = this.scroller
      if (s.scrollHeight > s.clientHeight + 1 || s.scrollWidth > s.clientWidth + 1) return // pannable → let it scroll
      if (Math.abs(ev.deltaY) < Math.abs(ev.deltaX)) return // horizontal intent
      ev.preventDefault()
      const now = Date.now()
      if (now < this.wheelNavCooldown) return
      this.wheelNavAccum += ev.deltaY
      if (Math.abs(this.wheelNavAccum) < 40) return
      const dir = this.wheelNavAccum > 0 ? 1 : -1
      this.wheelNavAccum = 0
      this.wheelNavCooldown = now + 400
      this.onSlideNav(dir)
    }, { passive: false })
    this.scroller.addEventListener('mousemove', (ev) => { this.lastPointer = { x: ev.clientX, y: ev.clientY } })

    // Middle-button drag pans. Until now the scrollbars were the only way to
    // move a zoomed slide, which puts the control at the edge of the screen
    // while the work is in the middle of it. Middle-drag is what design tools
    // do, and unlike space-drag it cannot collide with typing a space.
    //
    // Capture phase, because Selecto is bound to this same scroller and would
    // otherwise read the press as the start of a marquee.
    this.scroller.addEventListener('mousedown', (ev) => {
      // Middle button, or left button while space is held — the two gestures
      // every canvas tool offers. Space is the one most hands already know;
      // middle-drag is the one that works when a hand is on the mouse, and the
      // one #166 asked for. Neither exists on an Apple trackpad, which is why
      // a plain two-finger scroll still pans once the slide is zoomed past fit.
      // canGrabSpace is re-checked HERE, not just when space armed the pan: a
      // keyup can be missed (a native dialog, focus leaving mid-hold), and a
      // canvas stuck in pan mode would swallow the click that starts a text
      // edit. The press itself is the last honest moment to ask.
      if (ev.button !== 1 && !(ev.button === 0 && this.spaceHeld && this.canGrabSpace())) return
      ev.preventDefault() // suppress the OS autoscroll widget
      ev.stopPropagation()
      this.startPan(ev)
    }, true)
    // X11 pastes the selection on middle-click release; the drag consumed it
    this.scroller.addEventListener('auxclick', (ev) => {
      if (ev.button === 1) ev.preventDefault()
    })

    // Space arms the pan. It is unbound in the editor otherwise, but it DOES
    // page a scroll container by default, so the keydown has to be swallowed
    // while we own it. Never while text is being edited or a panel field has
    // focus — there a space is a space.
    window.addEventListener('keydown', (ev) => {
      if (ev.key !== ' ' || ev.repeat || this.spaceHeld || !this.canGrabSpace()) return
      ev.preventDefault()
      this.spaceHeld = true
      this.scroller.style.cursor = 'grab'
    })
    window.addEventListener('keyup', (ev) => {
      if (ev.key !== ' ' || !this.spaceHeld) return
      this.spaceHeld = false
      if (!this.panning) this.scroller.style.cursor = ''
    })
    // Losing the window with space down would otherwise leave it stuck armed
    window.addEventListener('blur', () => {
      this.spaceHeld = false
      if (!this.panning) this.scroller.style.cursor = ''
    })

    // Control box lives INSIDE the scaled host with rootContainer at body:
    // Moveable then works in slide-local coordinates (e.left/e.top are model
    // px), and `zoom` compensates the handles' visual size (set in relayout).
    this.moveable = new Moveable(this.scaleHost, {
      rootContainer: document.body,
      draggable: true,
      resizable: true,
      rotatable: true,
      origin: false,
      snappable: true,
      snapThreshold: 6,
      snapDirections: { top: true, left: true, bottom: true, right: true, center: true, middle: true },
      elementSnapDirections: { top: true, left: true, bottom: true, right: true, center: true, middle: true },
      isDisplaySnapDigit: false,
      throttleRotate: 1,
      rotationPosition: 'top',
      renderDirections: ['nw', 'n', 'ne', 'w', 'e', 'sw', 's', 'se'],
    })

    this.selecto = new Selecto({
      container: this.scroller,
      dragContainer: this.scroller,
      selectableTargets: ['.bento-el:not([data-locked])'],
      selectByClick: true,
      selectFromInside: false,
      toggleContinueSelect: 'shift',
      // A two-finger pinch (mobile Safari) must not start a marquee — it throws
      // off the selection box and has crashed the page. Only single-touch drags
      // rubber-band; the browser keeps its own gesture.
      dragCondition: (e) => {
        const touches = (e?.inputEvent as TouchEvent | undefined)?.touches
        return !touches || touches.length <= 1
      },
      // Marquee selects only elements it fully contains (clicking still
      // selects whatever is under the cursor via selectByClick).
      hitRate: 100,
    })

    this.wireMoveable()
    this.wireSelecto()

    // Mobile Safari: a two-finger pinch over the canvas zooms the PAGE, which
    // (mid-marquee) throws Selecto's coordinates off and has crashed the page.
    // So multi-touch is still swallowed here — page-pinch-zooming an editor
    // surface is never what you want. Single touch (scroll / marquee) is
    // untouched. Non-passive so preventDefault works.
    //
    // But swallowing it left the gesture meaning NOTHING. The editor has its own
    // zoom and, on a phone, only the two 44px buttons in the corner reach it —
    // while the deck opens at 19–27% on a handset, i.e. always needing zoom.
    // A pinch drives that zoom instead, and the fingers also pan, which is the
    // other half of the same gesture on every map and canvas ever shipped.
    let pinch: { d: number; zoom: number; mx: number; my: number } | null = null
    const spread = (t: TouchList) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY)
    const midX = (t: TouchList) => (t[0].clientX + t[1].clientX) / 2
    const midY = (t: TouchList) => (t[0].clientY + t[1].clientY) / 2
    const startPinch = (t: TouchList) => {
      pinch = { d: Math.max(1, spread(t)), zoom: this.zoom, mx: midX(t), my: midY(t) }
      // The first finger has already told Moveable a drag is starting, which
      // both moves an element under the pinch and PINS the scroller to where
      // that finger landed — so without this the zoom's own scrolling is
      // snapped straight back and the slide zooms about the wrong point.
      this.pinching = true
      ;(this.moveable as unknown as { stopDrag?: () => void }).stopDrag?.()
      // stopDrag() ABANDONS the gesture — it does not run dragEnd, so
      // commitFrames() never fires, no store.commit happens, and the
      // store 'doc' listener that re-renders from the model never runs.
      // The node therefore keeps the inline left/top that mv.on('drag')
      // wrote while the first finger was moving, and sits at a position the
      // document has never held. The model is safe; the VIEW is the lie, and
      // it does not self-correct — it survives deselection and persists until
      // some unrelated commit forces a render. So put the node back where the
      // model says it is. Exactly inverts the drag handler, which writes
      // left/top and nothing else.
      for (const node of this.selectedNodes()) {
        const el = this.store.element(node.dataset.elId ?? '')
        if (!el) continue
        node.style.left = `${el.x}px`
        node.style.top = `${el.y}px`
      }
      this.unfollow()
    }
    this.scroller.addEventListener('touchstart', (ev) => {
      if (ev.touches.length < 2) { pinch = null; return }
      ev.preventDefault()
      startPinch(ev.touches)
    }, { passive: false })
    this.scroller.addEventListener('touchmove', (ev) => {
      if (ev.touches.length < 2) return
      ev.preventDefault()
      // A finger can arrive mid-gesture (a second one lands after a drag has
      // begun); treat that as the start rather than measuring against nothing.
      if (!pinch) { startPinch(ev.touches); return }
      const d = spread(ev.touches)
      const mx = midX(ev.touches)
      const my = midY(ev.touches)
      if (d >= 1) this.zoomAround(pinch.zoom * (d / pinch.d), mx, my)
      // …and the midpoint's own travel pans, so one gesture both scales and
      // moves. Applied AFTER the zoom, which has already corrected the scroll
      // to keep the pinched point under the fingers.
      this.scroller.scrollLeft -= mx - pinch.mx
      this.scroller.scrollTop -= my - pinch.my
      pinch.mx = mx
      pinch.my = my
    }, { passive: false })
    const endPinch = (ev: TouchEvent) => {
      if (ev.touches.length >= 2) return
      pinch = null
      this.pinching = false
    }
    this.scroller.addEventListener('touchend', endPinch)
    this.scroller.addEventListener('touchcancel', endPinch)

    // Pin the scroller during Moveable gestures: snap guidelines can overflow
    // the stage and grow the scroll area, which made the slide jump around
    // mid-drag. Any scroll while a gesture is live is snapped straight back.
    let gestureLock = false
    let lockL = 0
    let lockT = 0
    this.scroller.addEventListener('scroll', () => {
      if (gestureLock && !this.pinching) {
        this.scroller.scrollLeft = lockL
        this.scroller.scrollTop = lockT
      }
    })
    const lockScroll = () => {
      gestureLock = true
      lockL = this.scroller.scrollLeft
      lockT = this.scroller.scrollTop
      // the REAL jump culprit: a scrollbar APPEARING mid-drag (guideline overflow)
      // shrinks the client box and re-centres the stage. If no bar is showing at
      // gesture start, forbid overflow for the drag so one can never appear.
      // (scrollbar-gutter covers the vertical bar; this covers horizontal too.)
      const s = this.scroller
      if (s.scrollHeight <= s.clientHeight && s.scrollWidth <= s.clientWidth) s.style.overflow = 'hidden'
    }
    const unlockScroll = () => { gestureLock = false; this.scroller.style.overflow = '' }
    for (const e of ['dragStart', 'resizeStart', 'rotateStart', 'dragGroupStart', 'resizeGroupStart', 'rotateGroupStart'])
      (this.moveable as unknown as { on: (e: string, f: () => void) => void }).on(e, lockScroll)
    for (const e of ['dragEnd', 'resizeEnd', 'rotateEnd', 'dragGroupEnd', 'resizeGroupEnd', 'rotateGroupEnd'])
      (this.moveable as unknown as { on: (e: string, f: () => void) => void }).on(e, unlockScroll)

    this.pathEditor = new PathEditor(this.scaleHost, store, () => this.syncTargets())
    this.pathEditor.setScaleGetter(() => this.scale)
    this.lineEditor = new LineEditor(this.scaleHost, store)
    this.lineEditor.setScaleGetter(() => this.scale)
    this.cropEditor = new CropEditor(this.scaleHost, store, () => this.scale, () => this.syncTargets())
    this.bezierEditor = new BezierEditor(this.scaleHost, store)
    this.bezierEditor.setScaleGetter(() => this.scale)
    document.addEventListener('bento:edit-crop', ((ev: CustomEvent) => {
      const id = String(ev.detail?.id ?? '')
      if (id) this.startCropEdit(id)
    }) as EventListener)
    document.addEventListener('bento:edit-path', ((ev: CustomEvent) => {
      this.startPathEdit(ev.detail.id)
    }) as EventListener)

    this.comments = new CommentsUI(store, this.stage, () => this.scale)
    this.stepBadges = new StepBadges(store, this.stage, () => this.scale)

    // Alt/Option-click digs through overlapping elements: first click grabs
    // the topmost, each further alt-click steps one element deeper (wrapping).
    // Capture phase so it wins over Selecto AND Moveable's control-box area,
    // which otherwise swallows clicks over the current selection.
    document.addEventListener('mousedown', (ev) => {
      this.altPress = null
      if (!ev.altKey || ev.button !== 0 || this.pathEditor.active || this.bezierEditor.active) return
      const r = this.scaleHost.getBoundingClientRect()
      if (ev.clientX < r.left || ev.clientX > r.right || ev.clientY < r.top || ev.clientY > r.bottom) return
      if (ev.target instanceof Element && ev.target.closest('.ed-sidebar, .ed-props, .ed-topbar')) return
      // Alt-DRAG on a resize/rotate handle means center-scale, not deep-select.
      // But below ~100% zoom a small element's edge handles cover its middle,
      // so aiming at a selected label lands on a handle: an Alt-press there
      // that Moveable did not turn into a drag was a click, and digs in
      // Moveable's own end handler (wireMoveable) — Moveable alone knows
      // whether the press was a drag, and deciding before it does let a jittery
      // click both dig AND commit the gesture as an (empty) undo step.
      if (ev.target instanceof Element && ev.target.closest('.moveable-control-box')) {
        this.altPress = { x: ev.clientX, y: ev.clientY }
        return
      }
      ev.preventDefault()
      ev.stopPropagation()
      this.deepSelect(ev.clientX, ev.clientY)
    }, true)

    // ⌘-click (Ctrl elsewhere) selects exactly the element under the pointer,
    // even a member of a group — the Figma rule. Decided on the click, not the
    // press, because a ⌘-press that moves is a duplicate-drag; the press has
    // already selected the whole group by then, and this narrows it. (Ctrl on
    // a Mac is the right-click, which has its own way in: the menu lists every
    // element under the pointer.)
    // A ⌘-press Moveable took as a drag never reaches this click (Gesto eats
    // the click after a drag); its dead zone is settled in the drag end handler.
    let modPress: { x: number; y: number; target: EventTarget | null } | null = null
    const isMod = (ev: MouseEvent) => (isMacOS() ? ev.metaKey : ev.ctrlKey)
    this.scroller.addEventListener('mousedown', (ev) => {
      modPress = ev.button === 0 && isMod(ev) ? { x: ev.clientX, y: ev.clientY, target: ev.target } : null
    }, true)
    this.scroller.addEventListener('click', (ev) => {
      const p = modPress
      modPress = null
      if (!p || !isMod(ev) || Math.hypot(ev.clientX - p.x, ev.clientY - p.y) > CLICK_SLOP) return
      this.selectExactAt(ev.clientX, ev.clientY, p.target)
    }, true)

    this.stage.addEventListener('dblclick', (ev) => {
      if (this.enterFrameAt(ev.clientX, ev.clientY)) return
      // Look for TextElement, and then CodeElement
      const selectors = [
        '.bento-el-text',
        '.bento-el-code'
      ]
      var textEl: HTMLElement | null = null
      for (const selector of selectors) {
        textEl = (ev.target as HTMLElement).closest<HTMLElement>(selector)
        if (textEl) break
      }
      if (textEl) { this.startTextEdit(textEl); return }
      const td = (ev.target as HTMLElement).closest<HTMLElement>('.bento-el-table td[data-c]')
      if (td) { this.editCellFromTd(td); return }
      // a picture: double-click opens crop mode (pan + zoom inside the frame)
      const pic = (ev.target as HTMLElement).closest<HTMLElement>('.bento-el-image')
      if (pic?.dataset.elId) this.startCropEdit(pic.dataset.elId)
    })

    // Touch has no double-click. Selecto and Moveable preventDefault the touch
    // stream they handle, so the synthesized mouse events never arrive on the
    // canvas — not click, and not dblclick. The route above is therefore
    // unreachable from a phone, and text simply could not be edited there.
    //
    // The gesture every touch editor uses for "open this" is a tap on the thing
    // a previous tap already selected, so that is what enters editing. Checking
    // the selection first is what keeps it safe: the tap that SELECTS an element
    // can never be the one that opens it, so nothing is swallowed.
    //
    // TOUCH events, not pointer events, and deliberately so. A pointer handler
    // runs for a mouse as well and has to filter itself back out by
    // pointerType; the compatibility mouse burst it leaves behind then has to
    // be filtered too — two separate chances to change desktop behaviour by
    // accident. A touch handler cannot fire for a mouse at all, and cancelling
    // the touchend stops the browser SYNTHESIZING that burst in the first
    // place, so there is nothing left to filter. (Suggested by @7jameslondon,
    // who tested the pointer version on a real iPhone.)
    let tap: { x: number; y: number; t: number; id: string | null; wasSelected: boolean } | null = null
    this.scroller.addEventListener('touchstart', (ev) => {
      // a second finger means a pinch, never a tap
      if (ev.touches.length !== 1) { tap = null; return }
      const t = ev.touches[0]
      const id = this.topElementAt(t.clientX, t.clientY)
      const sel = this.store.selection
      tap = {
        x: t.clientX, y: t.clientY, t: ev.timeStamp, id,
        // Asked HERE and not on release, because Selecto selects on the press:
        // by the time the finger lifts, the tap that merely selected has
        // already made this element the selection and would open the editor
        // on the FIRST tap.
        wasSelected: !!id && sel.length === 1 && sel[0] === id,
      }
    }, true)
    this.scroller.addEventListener('touchmove', (ev) => {
      const t = ev.touches[0]
      if (!tap || !t) return
      // a moved finger was a drag or a pan, not a tap
      if (Math.hypot(t.clientX - tap.x, t.clientY - tap.y) > TAP_SLOP) tap = null
    }, true)
    // non-passive: this is the listener that has to be able to cancel
    this.scroller.addEventListener('touchend', (ev) => {
      const start = tap
      tap = null
      if (!start || ev.touches.length || this.store.readOnly) return
      if (this.editing || this.editingCell || this.isPathEditing || this.isCropEditing) return
      const t = ev.changedTouches[0]
      if (!t) return
      if (Math.hypot(t.clientX - start.x, t.clientY - start.y) > TAP_SLOP) return
      if (ev.timeStamp - start.t > TAP_HOLD_MS) return // a held finger is a press
      if (!start.wasSelected) return // this tap is the one that selects
      const id = this.topElementAt(t.clientX, t.clientY)
      if (!id || id !== start.id) return // started and ended on the same element
      const sel = this.store.selection
      if (sel.length !== 1 || sel[0] !== id) return // selection moved under us
      const node = this.scaleHost.querySelector<HTMLElement>(`[data-el-id="${CSS.escape(id)}"]`)
      if (!node) return
      let opened = false
      if (node.classList.contains('bento-el-text')) {
        this.startTextEdit(node)
        opened = true
      } else if (node.classList.contains('bento-el-table')) {
        // a table opens the CELL under the thumb. Its <td>s are real DOM boxes,
        // so they can be hit-tested directly — but the control box is above
        // them, hence the whole stack rather than the topmost node.
        opened = this.editCellUnder(node, t.clientX, t.clientY)
      } else if (node.classList.contains('bento-el-image')) {
        // a picture opens crop mode: a finger pans, two fingers zoom
        this.startCropEdit(id)
        opened = true
      }
      // Cancel the tap we consumed. Without this the browser replays it as
      // mousedown → mouseup → click ~300ms later at the ORIGINAL screen point,
      // which focus() has by then scrolled away from to reveal the caret — so
      // Selecto read the ghost press as "outside the text being edited" and
      // committed the edit a blink after it opened.
      if (opened && ev.cancelable) ev.preventDefault()
    }, { passive: false })

    this.wireMeasure()

    new ResizeObserver(() => this.relayout()).observe(wrap)

    store.on('current', () => this.render())
    store.on('doc', () => this.render())
    store.on('selection', () => { this.trackEnteredGroup(); this.trackEnteredFrame(); this.syncTargets() })

    this.render()
  }

  // --- panning ----------------------------------------------------------------

  /** The keyboard's place, when what had it is gone. A stop for this once: a click must not leave it here. */
  focusSlide(): void {
    this.stage.tabIndex = -1
    this.stage.focus({ preventScroll: true })
    this.stage.addEventListener('blur', () => this.stage.removeAttribute('tabindex'), { once: true })
  }

  /**
   * Is space free to mean "pan" right now? Not while any text is being edited
   * on the canvas, and not while a panel field, the title or any other input
   * has focus — in all of those a space is a character the user typed.
   */
  private canGrabSpace(): boolean {
    if (this.editing || this.editingCell || this.isPathEditing) return false
    // a dialog or menu over the canvas: Space presses its focused button
    if (modalOpen()) return false
    const el = document.activeElement as HTMLElement | null
    if (!el) return true
    if (el.isContentEditable) return false
    const tag = el.tagName
    return tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT'
  }

  /**
   * Drag the canvas from wherever it is now. Shared by both gestures so they
   * cannot drift apart.
   *
   * The move/up listeners live on `window`: a pan that stops the moment the
   * pointer crosses the panel edge would be useless precisely when panning
   * matters, which is when the slide is bigger than the viewport.
   */
  private startPan(ev: MouseEvent) {
    const fromX = ev.clientX
    const fromY = ev.clientY
    const atLeft = this.scroller.scrollLeft
    const atTop = this.scroller.scrollTop
    this.panning = true
    this.scroller.style.cursor = 'grabbing'
    const move = (m: MouseEvent) => {
      this.scroller.scrollLeft = atLeft - (m.clientX - fromX)
      this.scroller.scrollTop = atTop - (m.clientY - fromY)
    }
    const up = () => {
      window.removeEventListener('mousemove', move, true)
      window.removeEventListener('mouseup', up, true)
      this.panning = false
      // still armed if space is down, so keep the open hand rather than reset
      this.scroller.style.cursor = this.spaceHeld ? 'grab' : ''
    }
    window.addEventListener('mousemove', move, true)
    window.addEventListener('mouseup', up, true)
  }

  // --- layout & rendering ---------------------------------------------------

  relayout() {
    const { width, height } = this.store.doc.size
    const availW = this.scroller.clientWidth - 64
    const availH = this.scroller.clientHeight - 64
    if (availW <= 0 || availH <= 0) return
    this.fitScale = Math.min(availW / width, availH / height)
    this.scale = this.fitScale * this.zoom
    this.stage.style.width = `${width * this.scale}px`
    this.stage.style.height = `${height * this.scale}px`
    // Pan room. Scrolling used to stop dead at the slide's edges, so at high
    // zoom a corner element could never be moved off the corner of the screen
    // to be worked on. Half a viewport of padding once the stage outgrows the
    // window is exactly enough for any point on the slide to reach the middle.
    //
    // None at all while the whole slide fits: padding there would put
    // scrollbars on a view that needs none, and — because the plain-wheel
    // slide-nav stands down whenever the canvas is pannable — would silently
    // cost the wheel gesture that walks slides. clientWidth is the padding
    // box, so writing padding here cannot disturb the fitScale computed above.
    const padX = width * this.scale > availW ? Math.round(this.scroller.clientWidth / 2) : 0
    const padY = height * this.scale > availH ? Math.round(this.scroller.clientHeight / 2) : 0
    // Changing the pan room moves the stage within the scroll canvas by exactly
    // that much, so changing it without compensating TELEPORTS the view. The
    // first relayout that turns padding on leaves the scroll at 0 — which is now
    // half a viewport of empty canvas, with the slide shoved off to the side and
    // clipped. setZoom re-centres afterwards and hid this; every OTHER route in
    // (opening a deck whose stage already overflows, a window resize, toggling a
    // panel) does not. Reported on a 1600x900 deck, whose stage outgrows the
    // canvas at ordinary zooms where the 1280x720 default still fits.
    const wasX = parseFloat(this.scroller.style.paddingLeft) || 0
    const wasY = parseFloat(this.scroller.style.paddingTop) || 0
    this.scroller.style.padding = padX || padY ? `${padY}px ${padX}px` : ''
    if (padX !== wasX) this.scroller.scrollLeft += padX - wasX
    if (padY !== wasY) this.scroller.scrollTop += padY - wasY
    this.scaleHost.style.transform = `scale(${this.scale})`
    this.moveable.zoom = 1 / this.scale
    this.moveable.updateRect()
    this.fitHandles()
    if (this.zoomLabel) this.zoomLabel.textContent = `${Math.round(this.scale * 100)}%`
    this.comments?.refresh()
    this.stepBadges?.refresh()
    this.drawRemote()
    this.scheduleMeasure()
  }

  // --- zoom ------------------------------------------------------------------

  /** The handles a selection gets, by its size ON SCREEN (Figma's rule): all
   *  eight when there is room, the four corners when the side handles would
   *  crowd it, none when even corners would cover it — the box still drags,
   *  and zooming in brings them back. Re-picked on every zoom and selection. */
  private fitHandles(targets = (this.moveable.target ?? []) as HTMLElement[]) {
    // (the new targets are passed in: moveable.target still reads the old
    // selection until its next render)
    // A re-render replaces the nodes a drag just moved; until the new ones are
    // targeted, the old ones are detached and measure 0×0. Measuring those took
    // every handle away after a drag, so only nodes still in the page count,
    // and with none to measure the handles stay as they are.
    if (targets.length && !(targets = targets.filter((n) => n.isConnected)).length) return
    let side = Infinity, long = Infinity
    if (targets.length) {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
      for (const n of targets) { const b = n.getBoundingClientRect(); x0 = Math.min(x0, b.left); y0 = Math.min(y0, b.top); x1 = Math.max(x1, b.right); y1 = Math.max(y1, b.bottom) }
      side = Math.min(x1 - x0, y1 - y0)
      long = Math.max(x1 - x0, y1 - y0)
    }
    // Small in BOTH directions loses its handles; a thin line of text (wide,
    // short) keeps its corners — it only lost them because its height was small
    const dirs = long < 24 ? [] : side < 64 ? ['nw', 'ne', 'sw', 'se'] : ['nw', 'n', 'ne', 'w', 'e', 'sw', 's', 'se']
    const now = (this.moveable.renderDirections ?? []) as string[]
    if (now.join() !== dirs.join()) this.moveable.renderDirections = dirs
    const turn = long >= 24
    if (this.moveable.rotatable !== turn) this.moveable.rotatable = turn
  }

  setZoom(zoom: number) {
    this.zoom = Math.min(Math.max(zoom, 0.5), 8)
    this.relayout()
    // keep the view centred on the slide as it grows/shrinks
    this.scroller.scrollLeft = (this.scroller.scrollWidth - this.scroller.clientWidth) / 2
    this.scroller.scrollTop = (this.scroller.scrollHeight - this.scroller.clientHeight) / 2
  }

  /**
   * Zoom while keeping the slide point under (clientX, clientY) still — what a
   * pinch means. setZoom re-centres on the slide instead, which is right for a
   * button and wrong for a gesture: the thing being pinched would slide out
   * from under the fingers doing the pinching.
   */
  private zoomAround(zoom: number, clientX: number, clientY: number) {
    const before = this.slidePointAt(clientX, clientY)
    const next = Math.min(Math.max(zoom, 0.5), 8)
    if (next === this.zoom) return
    this.zoom = next
    this.relayout()
    const after = this.slidePointAt(clientX, clientY)
    // put the same slide point back under the fingers
    this.scroller.scrollLeft += (before.x - after.x) * this.scale
    this.scroller.scrollTop += (before.y - after.y) * this.scale
  }

  /** While a drag is over a frame: the slot it will drop into — in the
   *  element's own frame (a reorder) or in another frame (`into`, the drop puts
   *  it inside) — or `out` when a child has left its frame (Figma's rules). */
  private slotDrag: { id: string; ids: string[]; slot: number; out: boolean; into?: string } | null = null

  /** Track a drag over frames: the slot among the target frame's children
   *  (the pointer past a sibling's middle is after it; a grid reads row by
   *  row), the insertion bar in that gap, and — when the drop would put the
   *  selection INTO a frame — the frame outlined as the drop target. ⌘/Ctrl
   *  held means "just move over it": no frame takes it. */
  private trackSlot(clientX: number, clientY: number, hold = false) {
    this.scaleHost.querySelector(':scope > .ed-slot-bar')?.remove()
    this.scaleHost.querySelector(':scope > .ed-drop-frame')?.remove()
    this.slotDrag = null
    if (this.pendingCopy) return
    const slide = this.store.slide
    const sel = this.store.selectedElements
    // each moving unit once: a selected child whose frame is selected travels with it
    const set = new Set(sel.map((e) => e.id))
    const ids = sel.filter((e) => !(e.parentId && set.has(e.parentId))).map((e) => e.id)
    if (!ids.length) return
    const pt = this.slidePointAt(clientX, clientY)
    const inside = (f: SlideElement) => pt.x >= f.x && pt.x <= f.x + f.w && pt.y >= f.y && pt.y <= f.y + f.h
    const one = ids.length === 1 ? this.store.element(ids[0]) : undefined
    const own = one?.parentId ? this.store.element(one.parentId) : undefined
    // the topmost frame under the pointer that can take the selection
    const target = hold ? undefined : [...slide.elements].reverse().find((f) =>
      isFrame(f) && !f.hidden && !ids.includes(f.id) && inside(f) && canAccept(slide, ids, f.id))
    if (isFrame(own) && (target?.id === own.id || (!target && inside(own)))) {
      // inside its own frame: a reorder, as before
      const slot = this.slotIn(own, pt, ids)
      this.slotDrag = { id: ids[0], ids, slot, out: false }
      this.drawSlotBar(own, ids, slot)
      return
    }
    if (target && isFrame(target)) {
      const slot = this.slotIn(target, pt, ids)
      this.slotDrag = { id: ids[0], ids, slot, out: false, into: target.id }
      this.drawSlotBar(target, ids, slot)
      const k = 1 / (this.scale || 1)
      const box = document.createElement('div')
      box.className = 'ed-drop-frame'
      box.dataset.frame = target.id
      Object.assign(box.style, { left: `${target.x}px`, top: `${target.y}px`, width: `${target.w}px`, height: `${target.h}px` })
      box.style.setProperty('--k', String(k))
      this.scaleHost.appendChild(box)
      return
    }
    // a child dragged past its frame's edge: the drop takes it out
    if (isFrame(own)) this.slotDrag = { id: ids[0], ids, slot: 0, out: true }
  }

  /** The slot a drop at `pt` takes among frame `f`'s children (the moving ones aside). */
  private slotIn(f: SlideElement, pt: { x: number; y: number }, ids: string[]): number {
    if (!isFrame(f)) return 0
    const sibs = frameChildren(this.store.slide, f).filter((e) => !ids.includes(e.id))
    const L = f.layout
    let slot = 0
    for (const sb of sibs) {
      const before = L.dir === 'grid'
        ? pt.y > sb.y + sb.h || (pt.y >= sb.y && pt.x > sb.x + sb.w / 2)
        : L.dir === 'col' ? pt.y > sb.y + sb.h / 2 : pt.x > sb.x + sb.w / 2
      if (before) slot++
    }
    return slot
  }

  /** The insertion bar, in the gap before the sibling the drop lands ahead of
   *  (after the last one at the end). */
  private drawSlotBar(f: SlideElement, ids: string[], slot: number) {
    if (!isFrame(f)) return
    const sibs = frameChildren(this.store.slide, f).filter((e) => !ids.includes(e.id))
    const L = f.layout
    const across = L.dir === 'col'
    const next = sibs[slot], prev = sibs[slot - 1]
    const ref = next ?? prev
    const half = L.gap / 2
    const [pt0, , , pl] = L.pad
    const k = 1 / (this.scale || 1)
    const bar = document.createElement('div')
    bar.className = 'ed-slot-bar'
    bar.dataset.slot = String(slot)
    const box = !ref
      ? (across ? { x: f.x + pl, y: f.y + pt0, w: f.w - 2 * pl, h: 3 * k } : { x: f.x + pl, y: f.y + pt0, w: 3 * k, h: f.h - 2 * pt0 })
      : across
        ? { x: ref.x, y: (next ? next.y - half : prev.y + prev.h + half) - 1.5 * k, w: ref.w, h: 3 * k }
        : { x: (next ? next.x - half : prev.x + prev.w + half) - 1.5 * k, y: ref.y, w: 3 * k, h: ref.h }
    Object.assign(bar.style, { left: `${box.x}px`, top: `${box.y}px`, width: `${box.w}px`, height: `${box.h}px` })
    bar.style.setProperty('--k', String(k))
    this.scaleHost.appendChild(bar)
  }

  /** Finish a drag over frames: into another frame at its slot, at a new slot
   *  in its own, or out of its frame. Reports whether it handled the drop (one
   *  undo step either way). */
  private dropInSlot(): boolean {
    const d = this.slotDrag
    this.slotDrag = null
    this.scaleHost.querySelector(':scope > .ed-slot-bar')?.remove()
    this.scaleHost.querySelector(':scope > .ed-drop-frame')?.remove()
    if (!d) return false
    const slide = this.store.slide
    if (d.into) {
      const into = d.into
      this.store.commit(() => { moveIntoFrame(slide, d.ids, into, d.slot) })
      this.store.select(d.ids)
      return true
    }
    const node = this.surface?.querySelector<HTMLElement>(`[data-el-id="${CSS.escape(d.id)}"]`)
    if (d.out) {
      // taken out: it stays where it was dropped, a free element again
      const x = Math.round((parseFloat(node?.style.left ?? '') || 0) * 10) / 10
      const y = Math.round((parseFloat(node?.style.top ?? '') || 0) * 10) / 10
      this.store.commit(() => { const el = this.store.element(d.id); if (el) { delete el.parentId; delete el.sizing; el.x = x; el.y = y } })
      return true
    }
    const el = this.store.element(d.id)
    const f = el?.parentId ? this.store.element(el.parentId) : undefined
    const at = isFrame(f) ? frameChildren(slide, f).filter((e) => e.id !== d.id).length : 0
    const from = isFrame(f) ? frameChildren(slide, f).findIndex((e) => e.id === d.id) : -1
    if (from < 0 || d.slot === from) { this.render(); return true } // dropped where it was: snap back, no step
    this.store.commit(() => { moveInFrame(slide, d.id, Math.min(d.slot, at)) })
    return true
  }

  /** Slide-local coordinates for a viewport point (the inverse of the stage
   *  transform). */
  private slidePointAt(clientX: number, clientY: number): { x: number; y: number } {
    const r = this.scaleHost.getBoundingClientRect()
    return { x: (clientX - r.left) / this.scale, y: (clientY - r.top) / this.scale }
  }

  zoomIn() { this.setZoom(this.zoom * 1.25) }
  zoomOut() { this.setZoom(this.zoom / 1.25) }
  zoomReset() { this.setZoom(1) }

  /** Where the pointer last was over the slide, or null if it is off it. */
  pointerOnSlide(): { x: number; y: number } | null {
    const p = this.lastPointer && this.slidePointAt(this.lastPointer.x, this.lastPointer.y)
    const { width, height } = this.store.doc.size
    return p && p.x >= 0 && p.y >= 0 && p.x <= width && p.y <= height ? p : null
  }

  setGhost(ghost: { slideId: string; ids: string[] } | null) {
    this.ghost = ghost
    this.render()
  }

  private isGhost(id: string) {
    return this.ghost?.slideId === this.store.slide.id && this.ghost.ids.includes(id)
  }

  private buildZoomBar() {
    const bar = document.createElement('div')
    bar.className = 'ed-zoombar'
    const mk = (label: string, title: string, onClick: () => void) => {
      const b = document.createElement('button')
      b.className = 'ed-zoombtn'
      b.textContent = label
      b.title = title
      b.addEventListener('click', onClick)
      return b
    }
    const label = mk('100%', t('Reset zoom to fit (⌘0)'), () => this.zoomReset())
    label.classList.add('ed-zoomlabel')
    this.zoomLabel = label
    bar.append(
      mk('−', t('Zoom out (⌘−)'), () => this.zoomOut()),
      label,
      mk('+', t('Zoom in (⌘+)'), () => this.zoomIn()),
    )
    this.wrap.appendChild(bar)
  }

  /** notified when the comment tool arms/disarms (topbar button state) */
  onCommentModeChange: ((on: boolean) => void) | null = null
  onSlideNav: ((dir: 1 | -1) => void) | null = null
  private wheelNavAccum = 0
  private wheelNavCooldown = 0
  private commentCleanup: (() => void) | null = null

  get isCommentMode() {
    return !!this.commentCleanup
  }

  /**
   * The unified comment tool. Armed: the next canvas click anchors a new
   * thread — on the ELEMENT under the cursor when there is one, else at
   * that POINT of the slide. Capture phase (Selecto/Moveable never see the
   * click); Esc or toggling again disarms.
   */
  /** Where a comment click at these client coords would anchor.
   *  Near-full-slide elements (photos, scrims) don't capture — a comment
   *  "here" on scenery means the spot, not the backdrop object. */
  private commentAnchorAt(clientX: number, clientY: number): { x: number; y: number; el?: SlideElement } | null {
    const r = this.scaleHost.getBoundingClientRect()
    const x = Math.round((clientX - r.left) / this.scale)
    const y = Math.round((clientY - r.top) / this.scale)
    const { width, height } = this.store.doc.size
    if (x < 0 || y < 0 || x > width || y > height) return null
    let hit: SlideElement | undefined
    const slideArea = width * height
    for (const el of this.store.slide.elements) {
      if (x < el.x || x > el.x + el.w || y < el.y || y > el.y + el.h) continue
      if (el.w * el.h >= slideArea * 0.8) continue
      const node = this.scaleHost.querySelector<HTMLElement>(`[data-el-id="${CSS.escape(el.id)}"]`)
      if (node && node.style.display !== 'none') hit = el
    }
    return { x, y, el: hit }
  }

  /** The curve editor, for the topbar's path pills (node types, close path). */
  get curves() { return this.bezierEditor }

  /** The comment tool is armed (C). */
  get isCommenting() { return !!this.commentCleanup }

  toggleCommentMode() {
    if (this.commentCleanup) {
      this.commentCleanup()
      return
    }
    this.wrap.style.cursor = 'crosshair' // the whole canvas area, grey included
    // live feedback: an amber outline over the element the comment would
    // anchor to, a pin-dot + coordinates where the point would land, or the
    // whole-slide outline plus a cursor-following chip out on the grey
    const hl = document.createElement('div')
    hl.className = 'ed-comment-hl'
    this.stage.appendChild(hl)
    const chip = document.createElement('div')
    chip.className = 'ed-comment-chip'
    chip.textContent = t('💬 whole slide')
    chip.style.display = 'none'
    this.stage.appendChild(chip)
    const cleanup = () => {
      this.commentCleanup = null
      this.wrap.style.cursor = ''
      hl.remove()
      chip.remove()
      document.removeEventListener('mousedown', onDown, true)
      document.removeEventListener('mousemove', onMove, true)
      document.removeEventListener('keydown', onKey, true)
      this.onCommentModeChange?.(false)
    }
    const onMove = (ev: MouseEvent) => {
      const inWrap = ev.target instanceof Element && !!ev.target.closest('.ed-canvas-wrap')
      const a = inWrap ? this.commentAnchorAt(ev.clientX, ev.clientY) : null
      if (!inWrap) {
        hl.style.display = 'none'
        chip.style.display = 'none'
        return
      }
      hl.style.display = ''
      if (!a) {
        // on the canvas but off the slide: the WHOLE SLIDE is the anchor.
        // Outline the slide AND pin a chip to the cursor — that's where the
        // user is looking.
        const { width, height } = this.store.doc.size
        hl.className = 'ed-comment-hl slide'
        hl.style.left = '-3px'
        hl.style.top = '-3px'
        hl.style.width = `${width * this.scale + 6}px`
        hl.style.height = `${height * this.scale + 6}px`
        hl.textContent = ''
        const stageR = this.stage.getBoundingClientRect()
        chip.style.display = ''
        chip.style.left = `${ev.clientX - stageR.left + 14}px`
        chip.style.top = `${ev.clientY - stageR.top + 6}px`
        return
      }
      chip.style.display = 'none'
      if (a.el) {
        hl.className = 'ed-comment-hl element'
        hl.style.left = `${a.el.x * this.scale - 3}px`
        hl.style.top = `${a.el.y * this.scale - 3}px`
        hl.style.width = `${a.el.w * this.scale + 6}px`
        hl.style.height = `${a.el.h * this.scale + 6}px`
        hl.textContent = ''
      } else {
        hl.className = 'ed-comment-hl pin'
        hl.style.left = `${a.x * this.scale}px`
        hl.style.top = `${a.y * this.scale}px`
        hl.style.width = ''
        hl.style.height = ''
        hl.textContent = `${a.x}, ${a.y}`
      }
    }
    const onDown = (ev: MouseEvent) => {
      const t = ev.target instanceof Element ? ev.target : null
      if (t?.closest('.ed-topbar')) return // let the 💬 toggle (or other tools) handle it
      if (!t?.closest('.ed-canvas-wrap')) {
        cleanup() // clicked some other UI: disarm without placing
        return
      }
      const a = this.commentAnchorAt(ev.clientX, ev.clientY)
      cleanup()
      ev.preventDefault()
      ev.stopPropagation()
      if (!a) this.comments.openNew() // off-slide canvas click = whole slide
      else this.comments.openNew(a.el?.id, a.el ? undefined : { x: a.x, y: a.y })
    }
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') cleanup()
    }
    this.commentCleanup = cleanup
    document.addEventListener('mousedown', onDown, true)
    document.addEventListener('mousemove', onMove, true)
    document.addEventListener('keydown', onKey, true)
    this.onCommentModeChange?.(true)
  }

  /** The group the author has stepped inside — by ⌘-click, Alt-click or a
   *  member's row in the layer list — or null. Inside it, members are picked
   *  one at a time, as in Figma. Kept as state rather than read off the
   *  selection's shape: shift-picking the rest of the members one by one makes
   *  the selection LOOK like a whole-group click, but the author is still
   *  inside, and a further shift-click must drop one member, not all. */
  private enteredGroup: string | null = null
  /** Step out of the entered group (Esc selects the whole of it again). */
  leaveGroup() { this.enteredGroup = null }

  /** Runs on every selection change. A selection that is part of one group
   *  (only ⌘-click, Alt-click and the layer list can make one — every canvas
   *  click grows to whole groups outside an entered one) enters that group;
   *  one that strays outside the entered group, or empties, leaves it. */
  private trackEnteredGroup() {
    const els = this.store.slide?.elements ?? []
    const sel = this.store.selection.map((id) => els.find((e) => e.id === id))
    const g = sel[0]?.groupId
    const inOne = !!g && sel.every((e) => e?.groupId === g)
    if (inOne && els.filter((e) => e.groupId === g).length > sel.length) this.enteredGroup = g
    else if (!inOne || g !== this.enteredGroup) this.enteredGroup = null
  }

  /** The frame the author has stepped into — double-click, ⌘-click, Alt-dig or
   *  a child's layer row — or null. Figma's rule: a click picks the outermost
   *  frame; inside an entered frame it picks that frame's direct children. */
  private enteredFrame: string | null = null

  /** Selected elements that all sit in one frame have entered it; anything
   *  else (the slide's top level, a mix, nothing) has left. */
  private trackEnteredFrame() {
    const sel = this.store.selectedElements
    const p = sel[0]?.parentId
    this.enteredFrame = p && sel.every((e) => e.parentId === p) ? p : null
  }

  /** What a click on `id` picks: the element at the entered frame's depth —
   *  its direct child — else the outermost frame holding it. */
  private liftToFrame(id: string): string {
    const byId = new Map(this.store.slide.elements.map((e) => [e.id, e]))
    const chain = [id]
    for (let q = byId.get(id)?.parentId; q && byId.has(q) && !chain.includes(q); q = byId.get(q)?.parentId) chain.push(q)
    const i = this.enteredFrame ? chain.indexOf(this.enteredFrame) : -1
    return i > 0 ? chain[i - 1] : chain[chain.length - 1]
  }

  /** Double-click into a frame: step in one level, to the element under the
   *  pointer at that depth. Reports whether it stepped (else the double-click
   *  means what it always did — edit the text under it). */
  private enterFrameAt(clientX: number, clientY: number): boolean {
    const hit = this.topElementAt(clientX, clientY)
    const sel = this.store.selection
    if (!hit || !sel.length) return false
    const byId = new Map(this.store.slide.elements.map((e) => [e.id, e]))
    const chain = [hit]
    for (let q = byId.get(hit)?.parentId; q && byId.has(q) && !chain.includes(q); q = byId.get(q)?.parentId) chain.push(q)
    // a whole group (a component's copy is one) is entered the same way: to
    // the member under the pointer — the outermost one, so a card in it comes
    // before its texts — and the group's members are picked one at a time
    const g = byId.get(sel[0])?.groupId
    if (g && g !== this.enteredGroup && sel.every((id) => byId.get(id)?.groupId === g)
      && this.store.slide.elements.filter((e) => e.groupId === g).length === sel.length) {
      const member = [...chain].reverse().find((id) => byId.get(id)?.groupId === g)
      if (!member) return false
      this.enteredGroup = g
      this.store.select([member])
      return true
    }
    if (sel.length !== 1) return false
    const i = chain.indexOf(sel[0])
    if (i <= 0) return false
    this.enteredFrame = sel[0]
    this.store.select([chain[i - 1]])
    return true
  }

  /** Grow a selection to whole groups: any member pulls in its groupId kin —
   *  except the members of the group the author has entered (enteredGroup).
   *  (⌘-click and Alt-click deep select bypass this — that's how you reach a member.) */
  private expandGroups(ids: string[]): string[] {
    const els = this.store.slide.elements
    const groups = new Set(
      ids.map((id) => els.find((e) => e.id === id)?.groupId).filter((g): g is string => !!g && g !== this.enteredGroup),
    )
    if (!groups.size) return ids
    const out = new Set(ids)
    for (const el of els) if (el.groupId && groups.has(el.groupId)) out.add(el.id)
    return [...out]
  }

  /** Open the table cell under a client point. Reports whether it found one. */
  private editCellUnder(node: HTMLElement, x: number, y: number): boolean {
    const td = document
      .elementsFromPoint(x, y)
      .map((n) => (n as HTMLElement).closest?.<HTMLElement>('td[data-c]'))
      .find((n): n is HTMLElement => !!n && node.contains(n))
    if (!td) return false
    this.editCellFromTd(td)
    return true
  }

  /** The element a client point lands on — the same answer Selecto's own click
   *  selection gives, because it is the same question: what is painted here?
   *  (A model-box hit test is NOT equivalent: decorative full-bleed elements
   *  overlap smaller ones in model space while sitting behind or beside them
   *  on screen.) Walking the whole stack rather than taking elementFromPoint is
   *  what steps over Moveable's control box, which covers whatever is selected. */
  private topElementAt(clientX: number, clientY: number): string | null {
    return this.elementsAt(clientX, clientY)[0] ?? null
  }

  /** Every element painted under a client point, topmost first: what a click
   *  reaches, then everything behind it. Rotation and the hidden hover set are
   *  already accounted for, because the browser answers from what it drew. */
  elementsAt(clientX: number, clientY: number): string[] {
    const ids: string[] = []
    for (const n of document.elementsFromPoint(clientX, clientY)) {
      const el = n.closest<HTMLElement>('.bento-el')
      const id = el?.dataset.elId
      if (id && !ids.includes(id) && this.scaleHost.contains(el)) ids.push(id)
    }
    return ids
  }

  /** ⌘-click: select exactly the element under the point, a group member
   *  included. Stands down where Alt-click's dig does (an editor owns the
   *  pointer) and over the floating controls Selecto also ignores. */
  private selectExactAt(clientX: number, clientY: number, target: EventTarget | null) {
    if (this.editing || this.pathEditor.active || this.bezierEditor.active || this.cropEditor.active) return
    if (target instanceof Element && target.closest(FLOATING_CONTROLS)) return
    const id = this.topElementAt(clientX, clientY)
    if (id && !this.isGhost(id)) this.store.select([id])
  }

  /** An Alt-press on Moveable's control box, waiting for Moveable to say
   *  whether it was a drag (centre-scale) or a click (dig). */
  private altPress: { x: number; y: number } | null = null

  /** Alt-click: select the element under the point, digging one step deeper
   *  below the current selection on each repeat. Walks the painted stack, not
   *  model boxes, for the reason topElementAt gives. */
  private deepSelect(clientX: number, clientY: number) {
    const topFirst = this.elementsAt(clientX, clientY)
    // A locked element paints but takes no pointer (#838), so the painted stack
    // never lists it; Alt-click is one of its two ways in (Layers the other), so
    // the locked ones whose box holds the point join the stack in paint order.
    const s = this.scaleHost.getBoundingClientRect(), k = this.scale || 1
    const px = (clientX - s.left) / k, py = (clientY - s.top) / k
    const els = this.store.slide.elements
    const locked = flagged(this.store.slide, 'locked')
    for (const el of els) {
      if (!locked.has(el.id) || topFirst.includes(el.id) || px < el.x || px > el.x + el.w || py < el.y || py > el.y + el.h) continue
      const at = topFirst.findIndex((id) => els.findIndex((e) => e.id === id) < els.indexOf(el))
      topFirst.splice(at < 0 ? topFirst.length : at, 0, el.id)
    }
    if (!topFirst.length) return
    let pick = topFirst[0]
    if (this.store.selection.length === 1) {
      const i = topFirst.indexOf(this.store.selection[0])
      if (i >= 0) pick = topFirst[(i + 1) % topFirst.length]
    }
    this.store.select([pick])
  }

  // --- Alt-hover measuring ---------------------------------------------------
  //
  // Hold Alt with something selected and point at another element: the gaps
  // between them are drawn, Figma-style. Inspection only — it never touches the
  // document, the selection or undo, and the layer is pointer-events: none, so
  // Alt-click's dig and Alt-drag's centre-scale are exactly what they were. It
  // lives in the scaled host like the presence layer, so pan and zoom carry it.

  private measureLayer: HTMLElement | null = null
  private hoverLayer: HTMLElement | null = null
  private altHeld = false
  /** ⌘ (Ctrl elsewhere) held: a click would select exactly what is under it */
  private modHeld = false
  /** the pointer over the canvas, or null once it has left */
  private hoverAt: { x: number; y: number } | null = null
  /** a button is down: a click, drag, resize or marquee owns the canvas */
  private pressing = false
  private measureRaf = 0

  private wireMeasure() {
    const setAlt = (on: boolean) => { if (on !== this.altHeld) { this.altHeld = on; this.scheduleMeasure() } }
    window.addEventListener('keydown', (ev) => { if (ev.key === 'Alt') setAlt(true) })
    window.addEventListener('keyup', (ev) => {
      if (ev.key !== 'Alt') return
      // Windows: Alt pressed and released alone opens the browser's menu bar.
      // Over the canvas that Alt was a measure, not a trip to the menu.
      if (this.hoverAt) ev.preventDefault()
      setAlt(false)
    })
    window.addEventListener('blur', () => { setAlt(false); this.modHeld = false; this.scheduleMeasure() })
    const modKey = isMacOS() ? 'Meta' : 'Control'
    window.addEventListener('keydown', (ev) => { if (ev.key === modKey && !this.modHeld) { this.modHeld = true; this.scheduleMeasure() } })
    window.addEventListener('keyup', (ev) => { if (ev.key === modKey) { this.modHeld = false; this.scheduleMeasure() } })
    this.store.on('selection', () => this.scheduleMeasure())
    this.scroller.addEventListener('mousemove', (ev) => {
      this.hoverAt = { x: ev.clientX, y: ev.clientY }
      this.modHeld = isMacOS() ? ev.metaKey : ev.ctrlKey
      // the event's own flags catch an Alt pressed while the window was
      // unfocused, and a release the window never heard: a native drag-and-drop
      // (a layer row, a file) ends without a mouseup, which left `pressing`
      // stuck on and the measure off for good
      this.altHeld = ev.altKey
      this.pressing = ev.buttons !== 0
      this.scheduleMeasure()
    })
    this.scroller.addEventListener('mouseleave', () => { this.hoverAt = null; this.scheduleMeasure() })
    this.scroller.addEventListener('scroll', () => this.scheduleMeasure(), { passive: true })
    // window capture: runs before the Alt-dig handler, which stops propagation
    window.addEventListener('mousedown', () => { this.pressing = true; this.scheduleMeasure() }, true)
    window.addEventListener('mouseup', () => { this.pressing = false; this.scheduleMeasure() }, true)
  }

  private scheduleMeasure() {
    if (!this.measureRaf) this.measureRaf = requestAnimationFrame(() => { this.measureRaf = 0; this.drawMeasure(); this.drawHover() })
  }

  /** What Alt-hover measures to: the element Alt-click would select first, the
   *  slide itself over empty canvas, or nothing over the selection. */
  private measureTarget(): { box: Box; isSlide: boolean } | null {
    const p = this.hoverAt
    const slide = this.store.slide
    if (!p || !slide) return null
    const id = this.elementsAt(p.x, p.y).find((i) => !this.isGhost(i))
    if (!id) return { box: { x: 0, y: 0, w: this.store.doc.size.width, h: this.store.doc.size.height }, isSlide: true }
    if (this.store.selection.includes(id)) return null
    const el = slide.elements.find((e) => e.id === id)
    return el ? { box: aabb(el), isSlide: false } : null
  }

  /** What a click here would select, outlined before the click (Figma's
   *  hover): ⌘ the exact element under the pointer, Alt the next one down the
   *  dig, no key the outermost frame or the whole group. Nothing over what is
   *  already selected, and nothing while a press or an editor owns the canvas. */
  private hoverTarget(): string[] {
    const p = this.hoverAt
    const busy = this.pressing || this.dragging || !!this.editing || !!this.editingCell || this.pathEditor.active
      || this.cropEditor.active || this.bezierEditor.active || this.store.readOnly
    if (!p || busy) return []
    const stack = this.elementsAt(p.x, p.y).filter((i) => !this.isGhost(i))
    if (!stack.length) return []
    const sel = this.store.selection
    let ids: string[]
    if (this.modHeld) ids = [stack[0]]
    else if (this.altHeld) {
      const i = sel.length === 1 ? stack.indexOf(sel[0]) : -1
      ids = [i >= 0 ? stack[(i + 1) % stack.length] : stack[0]]
    } else ids = this.expandGroups([this.liftToFrame(stack[0])])
    return ids.every((id) => sel.includes(id)) ? [] : ids
  }

  private drawHover() {
    const layer = this.hoverLayer ?? (this.hoverLayer = document.createElement('div'))
    layer.className = 'ed-hover-layer'
    const ids = this.hoverTarget()
    const els = ids.map((id) => this.store.element(id)).filter((e): e is SlideElement => !!e)
    if (!els.length) { layer.remove(); return }
    const b = union(els.map(aabb))
    if (!b) { layer.remove(); return }
    const inv = 1 / (this.scale || 1)
    let box = layer.firstElementChild as HTMLElement | null
    if (!box) { box = document.createElement('div'); layer.appendChild(box) }
    box.className = 'ed-hover-box'
    box.dataset.ids = ids.join(' ')
    Object.assign(box.style, { left: `${b.x}px`, top: `${b.y}px`, width: `${b.w}px`, height: `${b.h}px`, borderWidth: `${1.5 * inv}px` })
    if (layer.parentNode !== this.scaleHost || layer.nextSibling) this.scaleHost.appendChild(layer)
  }

  private drawMeasure() {
    const layer = this.measureLayer ?? (this.measureLayer = document.createElement('div'))
    layer.className = 'ed-measure-layer'
    layer.replaceChildren()
    const busy = this.pressing || !!this.editing || !!this.editingCell || this.pathEditor.active
      || this.cropEditor.active || this.bezierEditor.active
    const ref = !busy && this.altHeld ? union(this.store.selectedElements.map(aabb)) : null
    const hit = ref && this.measureTarget()
    if (!ref || !hit) { layer.remove(); return }
    const tgt = hit.box
    // last in the scaled host so it paints above the slide (as drawRemote does)
    if (layer.parentNode !== this.scaleHost || layer.nextSibling) this.scaleHost.appendChild(layer)
    const inv = 1 / (this.scale || 1)
    const line = (x1: number, y1: number, x2: number, y2: number, cls: string) => {
      const d = document.createElement('div')
      d.className = cls
      const h = y1 === y2
      d.style.left = `${Math.min(x1, x2) - (h ? 0 : inv / 2)}px`
      d.style.top = `${Math.min(y1, y2) - (h ? inv / 2 : 0)}px`
      d.style.width = h ? `${Math.abs(x2 - x1)}px` : `${inv}px`
      d.style.height = h ? `${inv}px` : `${Math.abs(y2 - y1)}px`
      d.style[h ? 'borderTopWidth' : 'borderLeftWidth'] = `${inv}px` // the dash; solid lines are background
      layer.appendChild(d)
    }
    if (!hit.isSlide) {
      const box = document.createElement('div')
      box.className = 'ed-measure-target'
      Object.assign(box.style, { left: `${tgt.x}px`, top: `${tgt.y}px`, width: `${tgt.w}px`, height: `${tgt.h}px`, borderWidth: `${inv}px` })
      layer.appendChild(box)
    }
    const { measures, guides } = measureBoxes(ref, tgt)
    for (const g of guides) line(g.x1, g.y1, g.x2, g.y2, g.kind === 'align' ? 'ed-measure-align' : 'ed-measure-dash')
    // labels are screen-sized; one that would land on an earlier one steps
    // aside, perpendicular to its line (ponytail: a fixed 3-step nudge, not a
    // layout solver — measures rarely number more than six)
    const placed: { x: number; y: number; w: number; h: number }[] = []
    for (const m of measures) {
      line(m.x1, m.y1, m.x2, m.y2, 'ed-measure-line')
      const text = fmt(m.value)
      const w = (text.length * 7 + 10) * inv, h = 17 * inv
      const horiz = m.y1 === m.y2
      let cx = (m.x1 + m.x2) / 2, cy = (m.y1 + m.y2) / 2
      const hits = () => placed.some((r) => Math.abs(r.x - cx) < (r.w + w) / 2 && Math.abs(r.y - cy) < (r.h + h) / 2)
      for (let i = 1; i <= 3 && hits(); i++) {
        if (horiz) cy = (m.y1 + m.y2) / 2 + i * (h + 2 * inv)
        else cx = (m.x1 + m.x2) / 2 + i * (w + 2 * inv)
      }
      placed.push({ x: cx, y: cy, w, h })
      const label = document.createElement('div')
      label.className = 'ed-measure-label'
      label.textContent = text
      label.style.left = `${cx}px`
      label.style.top = `${cy}px`
      label.style.transform = `translate(-50%, -50%) scale(${inv})`
      layer.appendChild(label)
    }
  }

  // --- crop editing (pan + zoom a picture inside its frame) --------------------

  get isCropEditing() { return this.cropEditor.active }

  startCropEdit(elId: string) {
    this.commitTextEdit()
    this.store.select([elId])
    this.cropEditor.start(elId)
    this.syncTargets()
  }

  /** finish crop editing; commit=false puts back what was there on entry */
  stopCropEdit(commit = true) {
    if (commit) this.cropEditor.commit()
    else this.cropEditor.cancel()
  }

  // --- motion-path editing ----------------------------------------------------

  get isPathEditing() {
    return this.pathEditor.active
  }

  startPathEdit(elId: string) {
    this.commitTextEdit()
    this.pathEditor.start(elId)
    this.syncTargets()
  }

  /** finish path editing; commit=false discards the changes */
  stopPathEdit(commit = true) {
    if (commit) this.pathEditor.commit()
    else {
      this.pathEditor.cancel()
      this.syncTargets()
    }
  }

  render() {
    this.followed.clear() // a render rebuilds every node from the model
    // A slide switch is a hard boundary for an inline edit. Commit against
    // the slide where editing began (or discard if that slide was remotely
    // deleted) before replacing the canvas DOM.
    if (this.editing && this.editingSlideId !== this.store.slide?.id) this.commitTextEdit()
    // Don't repaint out from under an in-progress inline edit. A remote collab
    // op landing must NOT tear down the text/cell node you're typing in — that
    // steals focus and resets the caret (the #1 rough edge reported at launch).
    // Defer the repaint and catch up the instant the edit commits; a burst of
    // remote ops coalesces into a single repaint then.
    if (this.editing) { this.pendingRender = true; this.followOpen(); return }
    this.pendingRender = false
    if (this.pathEditor?.active) this.pathEditor.cancel() // doc changed under us
    if (this.cropEditor?.active) this.cropEditor.cancel()
    const slide = this.store.slide
    // the canvas alone marks a formula that did not render (#540)
    const next = renderSlide(slide, this.store.doc, { mathHint: mathHintTitle, missingPicture: t('This picture is not in this copy. It appears when somebody who has it opens the document too.') })
    // hover-reveal slides: preview one set at a time; hidden sets are
    // display:none so they don't block selection
    const sets = [...new Set(slide.elements.map((e) => e.showOnHover).filter(Boolean))] as string[]
    if (sets.length) {
      const active = this.store.hoverPreview ?? slide.hover?.default ?? sets[0]
      for (const node of next.querySelectorAll<HTMLElement>('[data-show-on-hover]')) {
        if (node.dataset.showOnHover !== active) node.style.display = 'none'
      }
    }
    const lockedIds = flagged(slide, 'locked') // a locked frame locks its contents
    for (const node of next.querySelectorAll<HTMLElement>('[data-el-id]')) {
      if (this.isGhost(node.dataset.elId!)) node.classList.add('bento-el-ghost-cut')
      if (node.classList.contains('bento-el') && lockedIds.has(node.dataset.elId!)) node.dataset.locked = '1'
    }
    this.renderSetBar(sets)
    if (this.surface) this.surface.replaceWith(next)
    else this.scaleHost.appendChild(next)
    this.surface = next
    this.relayout()
    this.syncTargets()
    this.drawRemote()
  }

  // --- theme preview (the theme gallery's hover) --------------------------------

  private themePreview: HTMLElement | null = null

  /**
   * Draw `doc`'s one slide (themes.ts previewDoc: the current slide as a
   * theme would restyle it) over the canvas slide, at the same scale, or take
   * it away (null). DOM only: inert, hidden from assistive tech, opaque so
   * nothing of the live slide shows through, and never a store change. A
   * render keeps it (the surface is replaced in place, the overlay follows it).
   */
  showThemePreview(doc: BentoDoc | null, fields?: FieldContext) {
    this.themePreview?.remove()
    this.themePreview = null
    this.stage.classList.toggle('ed-theme-previewing', !!doc)
    const slide = doc?.slides[0]
    if (!doc || !slide || !this.surface) return
    const wrap = document.createElement('div')
    wrap.className = 'ed-theme-preview'
    wrap.setAttribute('aria-hidden', 'true')
    wrap.inert = true
    wrap.style.width = `${doc.size.width}px`
    wrap.style.height = `${doc.size.height}px`
    wrap.style.background = slideBackground(slide.background) || slideBackground(doc.theme.background) || '#FFFFFF'
    const drawn = renderSlide(slide, doc, { fields })
    // a hover-reveal slide shows one set at a time, as the canvas does
    const sets = [...new Set(slide.elements.map((e) => e.showOnHover).filter(Boolean))] as string[]
    if (sets.length) {
      const active = this.store.hoverPreview ?? slide.hover?.default ?? sets[0]
      for (const node of drawn.querySelectorAll<HTMLElement>('[data-show-on-hover]')) {
        if (node.dataset.showOnHover !== active) node.style.display = 'none'
      }
    }
    wrap.appendChild(drawn)
    this.surface.after(wrap)
    this.themePreview = wrap
  }

  // --- collaborator presence (colored outlines + name tags) -----------------

  private remotePeers: Peer[] = []
  private remoteLayer: HTMLElement | null = null

  setRemotePeers(peers: Peer[]) {
    this.remotePeers = peers
    this.drawRemote()
  }

  private drawRemote() {
    const slide = this.store.slide
    if (!slide) return
    if (!this.remoteLayer) {
      this.remoteLayer = document.createElement('div')
      this.remoteLayer.className = 'ed-remote-layer'
      this.scaleHost.appendChild(this.remoteLayer)
    }
    // layer stays last in the scaled host so outlines paint above the slide
    if (this.remoteLayer.nextSibling) this.scaleHost.appendChild(this.remoteLayer)
    this.remoteLayer.innerHTML = ''
    for (const peer of this.remotePeers) {
      if (peer.slide !== slide.id) continue
      const ids = new Set(peer.sel)
      if (peer.editing) ids.add(peer.editing)
      // the layer lives inside the scaled host — counter-scale strokes and
      // name tags so they stay readable at any zoom (same idea as
      // moveable.zoom = 1/scale)
      const inv = 1 / (this.scale || 1)
      let tagged = false
      for (const id of ids) {
        const el = slide.elements.find((e) => e.id === id)
        if (!el) continue
        const box = document.createElement('div')
        box.className = 'ed-remote-box'
        box.style.left = `${el.x}px`
        box.style.top = `${el.y}px`
        box.style.width = `${el.w}px`
        box.style.height = `${el.h}px`
        box.style.borderColor = cssColor(peer.color, '#888') // a peer's colour: gated
        box.style.borderWidth = `${2 * inv}px`
        if (el.rotation) box.style.transform = `rotate(${el.rotation}deg)`
        if (peer.editing === id) box.classList.add('ed-remote-editing')
        if (!tagged) {
          const tag = document.createElement('div')
          tag.className = 'ed-remote-tag'
          tag.style.background = cssColor(peer.color, '#888')
          const name = shownName(peer.name, t('Guest'))
          tag.textContent = peer.editing === id ? `✏️ ${name}` : name
          tag.style.transform = `scale(${inv})`
          tag.style.transformOrigin = 'bottom left'
          tag.style.bottom = '100%'
          tag.style.top = 'auto'
          box.appendChild(tag)
          tagged = true
        }
        this.remoteLayer.appendChild(box)
      }
    }
  }

  /**
   * Canvas set-switcher: when a slide has hover-reveal sets, a chip bar sits
   * above the stage so each set is one click away while editing. Selection
   * survives the switch when the selected element is in the shown set.
   */
  private renderSetBar(sets: string[]) {
    this.wrap.querySelector('.ed-setbar')?.remove()
    if (!sets.length) return
    const slide = this.store.slide
    const active = this.store.hoverPreview ?? slide.hover?.default ?? sets[0]
    const bar = document.createElement('div')
    bar.className = 'ed-setbar'
    const label = document.createElement('span')
    label.className = 'ed-setbar-label'
    label.textContent = t('Hover set:')
    bar.appendChild(label)
    for (const set of sets) {
      const chip = document.createElement('button')
      chip.className = 'ed-setchip'
      chip.textContent = set + (slide.hover?.default === set ? ' ●' : '')
      chip.title = slide.hover?.default === set
        ? `"${set}" — shown when nothing is hovered (default set)`
        : `Preview and edit the "${set}" hover set`
      if (set === active) chip.classList.add('active')
      chip.addEventListener('click', () => {
        this.store.hoverPreview = set
        this.render()
      })
      bar.appendChild(chip)
    }
    this.wrap.appendChild(bar)
  }

  /** Frame children moved by followFrames — put back by unfollow on an abandoned gesture. */
  private followed = new Set<string>()

  /**
   * Children follow a frame WHILE it is dragged or resized, not only on
   * release: lay out a throwaway copy of the slide with the frames at their
   * live boxes and move the children's nodes there. The model is untouched —
   * the release commits the frame and layout.ts derives the same boxes.
   */
  private followFrames() {
    const live = new Map<string, Pick<SlideElement, 'x' | 'y' | 'w' | 'h'>>()
    for (const n of this.selectedNodes()) {
      if (!isFrame(this.store.element(n.dataset.elId ?? ''))) continue
      live.set(n.dataset.elId!, {
        x: parseFloat(n.style.left) || 0, y: parseFloat(n.style.top) || 0,
        w: parseFloat(n.style.width) || 0, h: parseFloat(n.style.height) || 0,
      })
    }
    if (!live.size) return
    // shallow copies are enough: layout.ts writes only x/y/w/h
    const clone = { ...this.store.slide, elements: this.store.slide.elements.map((e) => ({ ...e, ...live.get(e.id) }) as SlideElement) }
    layoutSlide(clone)
    for (const e of clone.elements) {
      if (!e.parentId || live.has(e.id)) continue
      const node = this.surface?.querySelector<HTMLElement>(`[data-el-id="${CSS.escape(e.id)}"]`)
      if (!node) continue
      node.style.left = `${e.x}px`; node.style.top = `${e.y}px`
      node.style.width = `${e.w}px`; node.style.height = `${e.h}px`
      this.followed.add(e.id)
    }
    // the padding and gap bands follow too
    drawFrameOverlay(this.scaleHost, this.store, () => this.scale, false, clone)
  }

  private unfollow() {
    for (const id of this.followed) {
      const el = this.store.element(id)
      const node = this.surface?.querySelector<HTMLElement>(`[data-el-id="${CSS.escape(id)}"]`)
      if (!el || !node) continue
      node.style.left = `${el.x}px`; node.style.top = `${el.y}px`
      node.style.width = `${el.w}px`; node.style.height = `${el.h}px`
    }
    this.followed.clear()
  }

  private selectedNodes(): HTMLElement[] {
    if (!this.surface) return []
    return this.store.selection
      .map((id) => this.surface!.querySelector<HTMLElement>(`[data-el-id="${CSS.escape(id)}"]`))
      .filter((n): n is HTMLElement => !!n)
  }

  private syncTargets() {
    // A single selected line/curve/connector is edited with endpoint handles
    // (LineEditor), not Moveable's box — grab an end and drag it.
    const lockedNow = flagged(this.store.slide, 'locked')
    const sel = this.store.selectedElements.filter((e) => !lockedNow.has(e.id))
    // a locked element that IS selected (via Layers / Alt-click) gets the lock
    // marker instead of Moveable handles
    this.surface?.querySelectorAll('.bento-lock-sel').forEach((n) => n.classList.remove('bento-lock-sel'))
    for (const n of this.selectedNodes()) if (n.dataset.locked) n.classList.add('bento-lock-sel')
    this.scaleHost.style.setProperty('--lock-s', String(1 / (this.scale || 1)))
    const one = sel.length === 1 && !this.editing && !this.pathEditor.active && !this.cropEditor?.active ? sel[0] : null
    // Curves get true bezier handles (BezierEditor); lines and straight polygons
    // keep endpoint/anchor handles (LineEditor).
    const curve = !!one && isCurve(one)
    const lineLike = !!one && !curve && isLineLike(one)
    if (curve) { this.bezierEditor.attach(one!.id); this.lineEditor.detach() }
    else if (lineLike) { this.lineEditor.attach(one!.id); this.bezierEditor.detach() }
    else { this.lineEditor.detach(); this.bezierEditor.detach() }
    // an editor may decline (a compound path): then Moveable's box takes it
    const handled = this.bezierEditor.active || this.lineEditor.active
    drawFrameOverlay(this.scaleHost, this.store, () => this.scale, !!this.editing || !!this.pathEditor?.active || !!this.cropEditor?.active)
    drawGradientOverlay(this.scaleHost, this.store, () => this.scale, !!this.editing || !!this.pathEditor?.active || !!this.cropEditor?.active || handled)
    const targets = this.editing || this.pathEditor?.active || this.cropEditor?.active || handled ? [] : this.selectedNodes().filter((n) => !n.dataset.locked)
    // snap against slide bounds/center and every non-selected element
    const others = this.surface
      ? [this.surface, ...Array.from(this.surface.querySelectorAll<HTMLElement>('.bento-el'))].filter(
          (n) => !targets.includes(n),
        )
      : []
    this.moveable.elementGuidelines = others
    // Only reset targets when they actually changed — setting the same array
    // re-attaches gesture listeners a frame later and can swallow a drag that
    // starts immediately after.
    const current = (this.moveable.target ?? []) as HTMLElement[]
    const same = current.length === targets.length && targets.every((t, i) => current[i] === t)
    if (!same) this.moveable.target = targets
    this.moveable.updateRect()
    this.fitHandles(targets)
    // Keep Selecto's continue-select memory in lockstep with the store —
    // otherwise shift-click resurrects targets from a previously shown slide.
    this.selecto.setSelectedTargets(targets)
    this.updateTableHandles()
    this.stepBadges?.refresh()
    this.scheduleMeasure()
    this.drawMorphGhost(handled ? null : sel.length === 1 && !this.editing ? sel[0] : null)
  }

  // --- morph pairing (morph.ts) ---------------------------------------------

  private morphLayer: SVGSVGElement | null = null

  /** The selected element's frame on the slide it morphs from, dashed, and
   *  the curve it travels — only on a morph slide, only for a paired element. */
  private drawMorphGhost(el: SlideElement | null) {
    this.morphLayer?.remove()
    this.morphLayer = el ? morphGhost(this.store.doc, this.store.slide, el, this.scale) : null
    if (this.morphLayer) this.scaleHost.appendChild(this.morphLayer)
  }

  /** Show the slide `t` of the way through its morph in (0..1); null puts
   *  every node back by re-rendering. The Animate tab's Preview drives it. */
  previewMorph(t: number | null) {
    document.body.classList.toggle('ed-morph-previewing', t !== null)
    if (t === null || !this.surface) { this.render(); return }
    applyMorphPreview(this.surface, this.store.doc, this.store.slide, t)
  }

  // --- column resize handles (single selected table) --------------------------

  /** Show draggable dividers on the boundaries of a lone selected table. */
  private updateTableHandles() {
    this.surface?.querySelectorAll('.bento-col-handle').forEach((h) => h.remove())
    if (this.editing) return
    const ids = this.store.selection
    if (ids.length !== 1) return
    const el = this.store.element(ids[0])
    if (!el || el.type !== 'table' || el.columns.length < 2) return
    const node = this.surface?.querySelector<HTMLElement>(`[data-el-id="${CSS.escape(el.id)}"]`)
    if (!node) return
    const total = el.columns.reduce((s, c) => s + (c.w || 0), 0) || 1
    let acc = 0
    for (let i = 0; i < el.columns.length - 1; i++) {
      acc += el.columns[i].w || 0
      const handle = document.createElement('div')
      handle.className = 'bento-col-handle'
      handle.style.cssText =
        `position:absolute;top:0;height:${el.h}px;width:11px;` +
        `left:${(acc / total) * el.w - 5.5}px;cursor:col-resize;z-index:5;`
      handle.addEventListener('pointerdown', (ev) => this.startColResize(ev, el.id, i))
      node.appendChild(handle)
    }
  }

  /** Drag a column divider: adjust the two adjacent weights, commit on release. */
  private startColResize(ev: PointerEvent, id: string, i: number) {
    ev.preventDefault()
    ev.stopPropagation()
    const el = this.store.element(id)
    if (!el || el.type !== 'table') return
    const node = this.surface?.querySelector<HTMLElement>(`[data-el-id="${CSS.escape(id)}"]`)
    if (!node) return
    const startX = ev.clientX
    const w0 = el.columns[i].w || 0
    const w1 = el.columns[i + 1].w || 0
    const pair = w0 + w1
    const min = pair * 0.12
    const cols = node.querySelectorAll<HTMLElement>('col')
    const handles = [...node.querySelectorAll<HTMLElement>('.bento-col-handle')]
    const total = el.columns.reduce((s, c) => s + (c.w || 0), 0) || 1
    let live0 = w0
    let live1 = w1
    const onMove = (e: PointerEvent) => {
      const dFrac = ((e.clientX - startX) / this.scale / el.w) * total
      live0 = Math.min(Math.max(w0 + dFrac, min), pair - min)
      live1 = pair - live0
      // live DOM update only — no store write until release
      if (cols[i]) cols[i].style.width = `${(live0 / total) * 100}%`
      if (cols[i + 1]) cols[i + 1].style.width = `${(live1 / total) * 100}%`
      let a = 0
      for (let k = 0; k < el.columns.length - 1; k++) {
        a += k === i ? live0 : k === i + 1 ? live1 : el.columns[k].w || 0
        if (handles[k]) handles[k].style.left = `${(a / total) * el.w - 5.5}px`
      }
    }
    const onUp = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      this.store.commit(() => {
        const tb = this.store.element(id) as TableElement
        if (tb?.columns[i] && tb.columns[i + 1]) {
          tb.columns[i].w = live0
          tb.columns[i + 1].w = live1
        }
      })
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  // --- moveable -------------------------------------------------------------

  /** ⌘/Ctrl-drag duplicate: originals move, copies stay behind (committed at drag end) */
  private pendingCopy: SlideElement[] | null = null
  /** a Moveable drag is in progress, and whether Esc called it off */
  private dragging = false
  private dragCancelled = false

  /** A copy-drag moves the originals and commits the stationary copies on
   *  release. Until then the spot copied FROM would stand empty — the copy
   *  seemed to vanish and reappear — so a still clone of each original (its
   *  subtree included) is left where it was, inert, for the drag. */
  private leaveGhosts(ids: string[]) {
    this.clearGhosts()
    for (const id of ids) {
      const node = this.scaleHost.querySelector<HTMLElement>(`[data-el-id="${CSS.escape(id)}"]`)
      if (!node) continue
      const clone = node.cloneNode(true) as HTMLElement
      for (const n of [clone, ...clone.querySelectorAll<HTMLElement>('[data-el-id],[data-flip-id]')]) {
        delete n.dataset.elId
        delete n.dataset.flipId
      }
      clone.classList.add('ed-copy-ghost')
      clone.removeAttribute('id')
      node.before(clone)
    }
  }

  private clearGhosts() {
    for (const g of this.scaleHost.querySelectorAll('.ed-copy-ghost')) g.remove()
  }

  /** A Shift press that Selecto handed to Moveable because it landed on the
   *  selection (or inside a group's box) — see the click handlers below. */
  private shiftPressOnSelection = false

  /** Shift-click toggles the element painted under the cursor in or out of the
   *  selection, whole groups at a time. */
  private toggleAt(clientX: number, clientY: number) {
    const hit = this.topElementAt(clientX, clientY)
    if (!hit || this.isGhost(hit)) return
    const id = this.liftToFrame(hit)
    const kin = this.expandGroups([id])
    const sel = this.store.selection
    this.store.select(sel.includes(id) ? sel.filter((s) => !kin.includes(s)) : [...sel, ...kin.filter((k) => !sel.includes(k))])
  }

  private hud: TransformHud

  private wireMoveable() {
    const mv = this.moveable
    // start positions per target — Shift axis-locks against these
    const dragStarts = new Map<HTMLElement, { left: number; top: number }>()

    /** where the press that started this gesture landed (client px) */
    let pressAt = { x: 0, y: 0 }
    const noteDragStart = (target: HTMLElement, inputEvent: MouseEvent | undefined) => {
      dragStarts.set(target, {
        left: parseFloat(target.style.left) || 0,
        top: parseFloat(target.style.top) || 0,
      })
      if (inputEvent && (inputEvent.metaKey || inputEvent.ctrlKey) && !this.pendingCopy) {
        // duplicate-drag: snapshot the selection now; the stationary copies
        // are committed in one undo step together with the moved frames
        this.pendingCopy = withDescendants(this.store.slide, this.store.selectedElements).map(
          (el) => JSON.parse(JSON.stringify(el)) as SlideElement,
        )
        this.leaveGhosts(this.pendingCopy.map((el) => el.id))
      }
    }
    const axisLock = (target: HTMLElement, left: number, top: number, ev: { inputEvent?: MouseEvent; dist?: number[] }) => {
      const start = dragStarts.get(target)
      if (!start || !ev.inputEvent?.shiftKey || !ev.dist) return { left, top }
      return Math.abs(ev.dist[0]) >= Math.abs(ev.dist[1])
        ? { left, top: start.top }
        : { left: start.left, top }
    }

    mv.on('dragStart', (e) => {
      this.dragging = true
      pressAt = { x: e.clientX, y: e.clientY }
      noteDragStart(e.target as HTMLElement, e.inputEvent as MouseEvent)
    })
    mv.on('dragGroupStart', (e) => {
      this.dragging = true
      pressAt = { x: e.clientX, y: e.clientY }
      e.events.forEach((ev) => noteDragStart(ev.target as HTMLElement, e.inputEvent as MouseEvent))
    })
    mv.on('drag', (e) => {
      const p = axisLock(e.target as HTMLElement, e.left, e.top, e)
      e.target.style.left = `${p.left}px`
      e.target.style.top = `${p.top}px`
      this.hud.show(`X ${hudNum(p.left)}  Y ${hudNum(p.top)}`, e.clientX, e.clientY)
      this.followFrames()
      const ie = e.inputEvent as MouseEvent | undefined
      this.trackSlot(e.clientX, e.clientY, !!(ie?.metaKey || ie?.ctrlKey))
    })
    mv.on('dragGroup', (e) => {
      e.events.forEach((ev) => {
        const p = axisLock(ev.target as HTMLElement, ev.left, ev.top, ev)
        ev.target.style.left = `${p.left}px`
        ev.target.style.top = `${p.top}px`
      })
      // the selection box's corner, as one element's X Y reads; the offset second
      const left = Math.min(...e.events.map((ev) => parseFloat(ev.target.style.left) || 0))
      const top = Math.min(...e.events.map((ev) => parseFloat(ev.target.style.top) || 0))
      const [dx, dy] = e.events[0]?.dist ?? [0, 0]
      this.hud.show(`X ${hudNum(left)}  Y ${hudNum(top)} · Δ ${hudNum(dx)}, ${hudNum(dy)}`, e.clientX, e.clientY)
      this.followFrames()
      const ie = e.inputEvent as MouseEvent | undefined
      this.trackSlot(e.clientX, e.clientY, !!(ie?.metaKey || ie?.ctrlKey))
    })
    // Shift while resizing keeps the aspect ratio; Alt/Option scales from
    // the center (both live per move, combinable)
    const resizeCenters = new Map<HTMLElement, { cx: number; cy: number }>()
    const noteResizeStart = (target: HTMLElement) => {
      resizeCenters.set(target, {
        cx: (parseFloat(target.style.left) || 0) + (parseFloat(target.style.width) || 0) / 2,
        cy: (parseFloat(target.style.top) || 0) + (parseFloat(target.style.height) || 0) / 2,
      })
    }
    const applyResize = (
      target: HTMLElement,
      w: number,
      h: number,
      left: number,
      top: number,
      inputEvent: MouseEvent | undefined,
    ) => {
      target.style.width = `${w}px`
      target.style.height = `${h}px`
      // Shrink text on overflow: the text follows the box live (DOM only; the
      // release commits the frame and the refit happens in that step)
      const fitEl = target.dataset.elId ? this.store.element(target.dataset.elId) : undefined
      const fitInner = target.querySelector<HTMLElement>(':scope > .bento-text-inner')
      if (fitEl?.type === 'text' && fitInner && autofitActive(fitEl)) previewAutofit(target, fitInner, fitEl, this.store.doc)
      const c = resizeCenters.get(target)
      if (inputEvent?.altKey && c) {
        target.style.left = `${c.cx - w / 2}px`
        target.style.top = `${c.cy - h / 2}px`
      } else {
        target.style.left = `${left}px`
        target.style.top = `${top}px`
      }
    }
    // Shift keeps the ratio — except for an element whose padlock is on (an
    // image's is on unless turned off): its own setting is the default and
    // Shift is the one-drag exception either way — a locked element is freed
    // by Shift, an unlocked one held.
    const syncKeepRatio = (inputEvent: MouseEvent | undefined, target: HTMLElement) => {
      const el = target.dataset.elId ? this.store.element(target.dataset.elId) : undefined
      const locked = !!el && ratioLocked(el)
      const want = inputEvent?.shiftKey ? !locked : locked
      if (mv.keepRatio !== want) mv.keepRatio = want
    }
    mv.on('resizeStart', (e) => {
      syncKeepRatio(e.inputEvent as MouseEvent, e.target as HTMLElement)
      noteResizeStart(e.target as HTMLElement)
    })
    mv.on('resize', (e) => {
      syncKeepRatio(e.inputEvent as MouseEvent, e.target as HTMLElement)
      applyResize(e.target as HTMLElement, e.width, e.height, e.drag.left, e.drag.top, e.inputEvent as MouseEvent)
      this.hud.show(`${hudNum(e.width)} × ${hudNum(e.height)}`, e.clientX, e.clientY)
      this.followFrames()
    })
    mv.on('resizeGroupStart', (e) => e.events.forEach((ev) => noteResizeStart(ev.target as HTMLElement)))
    mv.on('resizeGroup', (e) => {
      e.events.forEach((ev) => applyResize(ev.target as HTMLElement, ev.width, ev.height, ev.drag.left, ev.drag.top, e.inputEvent as MouseEvent))
      this.followFrames()
    })
    // Shift-click over the selection. Selecto never sees it: once two or more
    // elements are selected, Moveable's group area covers their whole bounding
    // box, and Selecto backs off for anything Moveable owns — so an element
    // sitting inside that box could not be added, and a selected one could not
    // be removed. Toggled here, on Moveable's click (a press that did not become
    // a drag), because Shift-DRAG on the selection is an axis-locked move.
    // The event's own clientX/Y, not inputEvent's: a TouchEvent has none.
    const onClick = (e: { clientX: number; clientY: number }) => {
      if (!this.shiftPressOnSelection) return
      this.shiftPressOnSelection = false
      this.toggleAt(e.clientX, e.clientY)
    }
    mv.on('click', onClick)
    mv.on('clickGroup', onClick)
    // Shift while rotating snaps to 15° steps
    mv.on('rotateStart', (e) => { mv.throttleRotate = (e.inputEvent as MouseEvent | undefined)?.shiftKey ? 15 : 1 })
    mv.on('rotate', (e) => {
      mv.throttleRotate = (e.inputEvent as MouseEvent | undefined)?.shiftKey ? 15 : 1
      e.target.style.transform = `rotate(${e.rotation}deg)`
      this.hud.show(`${hudNum(((e.rotation % 360) + 360) % 360)}°`, e.clientX, e.clientY)
    })
    mv.on('rotateGroup', (e) => e.events.forEach((ev) => {
      ev.target.style.transform = ev.transform
    }))

    /** Commit the gesture; reports whether the document changed. */
    const commitFrames = (): boolean => {
      const copies = this.pendingCopy
      this.pendingCopy = null
      if (copies?.length) {
        // one undo step: stationary duplicates (fresh ids) + moved originals
        const nodes = this.selectedNodes()
        const frames = nodes.map((node) => ({
          id: node.dataset.elId!,
          x: parseFloat(node.style.left) || 0,
          y: parseFloat(node.style.top) || 0,
        }))
        this.store.commit(() => {
          const dupes = freshGroups(copies.map((el) => ({ ...el, id: uid(el.type[0]) })), copies)
          adoptComponents(dupes, this.store.doc) // one main per component: an Alt-dragged main leaves a copy
          this.store.slide.elements.push(...dupes)
          for (const f of frames) {
            const el = this.store.element(f.id)
            if (!el) continue
            el.x = Math.round(f.x * 10) / 10
            el.y = Math.round(f.y * 10) / 10
          }
        })
        return true
      }
      return this.commitDomFrames(this.selectedNodes())
    }
    // Every gesture ends here. An Alt-press on the control box (see the dig
    // handler) that Moveable did not take as a drag — or whose drag changed
    // nothing, e.g. a jitter that snapped straight back — was a click: it digs.
    const end = ({ isDrag }: { isDrag: boolean }) => {
      this.hud.hide()
      const alt = this.altPress
      this.altPress = null
      const changed = isDrag && commitFrames()
      if (alt && !changed) this.deepSelect(alt.x, alt.y)
    }
    // A ⌘-press is a duplicate-drag only past CLICK_SLOP — the ⌘-click's own
    // dead zone. Inside it the press was a ⌘-click: the copies are dropped,
    // the nudged originals put back, and the click selects exactly.
    const endDrag = (e: { isDrag: boolean; clientX: number; clientY: number }) => {
      this.hud.hide()
      this.clearGhosts()
      if (this.dragCancelled) { cancelDrag(); return }
      if (this.pendingCopy && Math.hypot(e.clientX - pressAt.x, e.clientY - pressAt.y) <= CLICK_SLOP) {
        this.pendingCopy = null
        this.altPress = null
        if (e.isDrag) this.render()
        this.selectExactAt(pressAt.x, pressAt.y, null)
        return
      }
      if (!e.isDrag) this.pendingCopy = null
      if (e.isDrag && this.slotDrag) { this.hud.hide(); this.altPress = null; this.dropInSlot(); return }
      this.slotDrag = null
      this.scaleHost.querySelector(':scope > .ed-slot-bar')?.remove()
      this.scaleHost.querySelector(':scope > .ed-drop-frame')?.remove()
      end(e)
    }
    // Esc mid-drag: nothing is committed, the originals go back where the model has them
    const cancelDrag = () => {
      this.dragCancelled = false
      this.dragging = false
      this.pendingCopy = null
      this.altPress = null
      this.slotDrag = null
      this.hud.hide()
      this.clearGhosts()
      this.scaleHost.querySelector(':scope > .ed-slot-bar')?.remove()
      this.scaleHost.querySelector(':scope > .ed-drop-frame')?.remove()
      this.render()
    }
    const finish = (e: { isDrag: boolean; clientX: number; clientY: number }) => { this.dragging = false; endDrag(e) }
    mv.on('dragEnd', finish)
    mv.on('dragGroupEnd', finish)
    // Esc during a move or copy-drag cancels it: no copy left, originals back
    window.addEventListener('keydown', (ev) => {
      if (ev.key !== 'Escape' || !this.dragging) return
      ev.preventDefault()
      ev.stopPropagation()
      this.dragCancelled = true
      mv.stopDrag()
      // stopDrag ends Moveable's gesture without its dragEnd: finish here
      if (this.dragCancelled) cancelDrag()
    }, true)
    mv.on('resizeEnd', (e) => { mv.keepRatio = false; end(e) })
    mv.on('resizeGroupEnd', end)
    mv.on('rotateEnd', (e) => { mv.throttleRotate = 1; end(e) })
    mv.on('rotateGroupEnd', end)
  }

  /** Read live DOM styles back into the model in one undo step. Reports
   *  whether anything changed. */
  private commitDomFrames(nodes: HTMLElement[]): boolean {
    if (!nodes.length) return false
    const frames = nodes.map((node) => {
      const rotation = /rotate\((-?[\d.]+)deg\)/.exec(node.style.transform)
      return {
        id: node.dataset.elId!,
        x: parseFloat(node.style.left) || 0,
        y: parseFloat(node.style.top) || 0,
        w: parseFloat(node.style.width) || 1,
        h: parseFloat(node.style.height) || 1,
        rotation: rotation ? Math.round(parseFloat(rotation[1]) * 10) / 10 : 0,
      }
    })
    const r = (v: number) => Math.round(v * 10) / 10
    // a gesture that ends where it began (a jittery click, a drag out and
    // back) changes nothing, and store.commit would still record an undo step
    const changed = frames.some((f) => {
      const el = this.store.element(f.id)
      return el && (el.x !== r(f.x) || el.y !== r(f.y) || el.w !== r(f.w) || el.h !== r(f.h) || (el.rotation ?? 0) !== f.rotation)
    })
    if (!changed) return false
    this.store.commit(() => {
      for (const f of frames) {
        const el = this.store.element(f.id)
        if (!el) continue
        el.x = r(f.x)
        el.y = r(f.y)
        el.w = r(f.w)
        el.h = r(f.h)
        el.rotation = f.rotation
      }
    })
    return true
  }

  // --- selecto ----------------------------------------------------------------

  private wireSelecto() {
    this.selecto.on('dragStart', (e) => {
      const target = e.inputEvent.target as HTMLElement
      // floating controls over the canvas are not marquee territory
      if (target.closest(FLOATING_CONTROLS)) {
        e.stop()
        return
      }
      if (this.pathEditor?.active) {
        e.stop() // the path overlay owns the pointer while editing
        return
      }
      if (this.cropEditor?.active) {
        // a press on the grey surround ends the crop, like a click outside
        // the frame does on the slide; nothing starts a marquee under it
        this.cropEditor.commit()
        e.stop()
        return
      }
      if (this.editing) {
        // editing a table cell: clicking a DIFFERENT cell switches to it
        if (this.editingCell) {
          const td = (target as HTMLElement)?.closest?.<HTMLElement>('td[data-c]')
          if (td && this.editing.contains(td)) {
            const already = Number(td.dataset.r) === this.editingCell.r && Number(td.dataset.c) === this.editingCell.c
            if (!already) { this.editCellFromTd(td); e.stop(); return }
            return // same cell: let contentEditable place the caret
          }
        }
        // clicking outside the text being edited commits it; inside, do nothing
        if (!this.editing.contains(target)) this.commitTextEdit()
        e.stop()
        return
      }
      const selected = this.selectedNodes()
      this.shiftPressOnSelection = false
      // the Select-only tool: a press anywhere starts the marquee, never a move
      if (!this.marqueeOnly && (
        this.moveable.isMoveableElement(target) ||
        selected.some((n) => n === target || n.contains(target))
      )) {
        // let Moveable take the drag; a Shift press that never moves is a
        // toggle, resolved in Moveable's click handler
        this.shiftPressOnSelection = (e.inputEvent as MouseEvent).shiftKey
        e.stop()
      }
    })

    this.selecto.on('selectEnd', (e) => {
      const locked = flagged(this.store.slide, 'locked')
      const ids = [...new Set((e.selected as HTMLElement[])
        .map((n) => n.dataset.elId)
        .filter((id): id is string => !!id && !this.isGhost(id)) // a marquee never picks up a ghost
        .filter((id) => !locked.has(id)) // ...nor a locked element, or one in a locked frame (#838)
        .map((id) => this.liftToFrame(id)))] // a click or a marquee picks frames, not what is inside them
      const was = this.store.selection.join('|')
      this.store.select(this.expandGroups(ids))
      if (e.isDragStartEnd && !this.marqueeOnly && this.store.selection.join('|') === was) {
        // a press on what is inside a selected frame (its text paints over
        // it, so the press is not on the frame's node) picked that frame
        // again: the target did not change, so waitToChangeTarget would never
        // resolve — the press moved nothing, and it could not leave a row.
        // Hand it over now.
        e.inputEvent.preventDefault()
        const nodes = this.selectedNodes()
        if (nodes.length) this.moveable.dragStart(e.inputEvent, nodes[0])
      } else if (e.isDragStartEnd && !this.marqueeOnly && [this.lineEditor, this.bezierEditor].some((x) => x.active && this.store.selection.join() === x.elementId)) {
        // a line or path just selected by this press: its editor, not
        // Moveable (which has no target for it), moves it — one gesture
        e.inputEvent.preventDefault()
        const ed = this.lineEditor.active ? this.lineEditor : this.bezierEditor
        ed.dragBody(e.inputEvent as MouseEvent)
      } else if (e.isDragStartEnd && !this.marqueeOnly) {
        e.inputEvent.preventDefault()
        // Hand this same press to Moveable, so pressing an unselected element and
        // dragging moves it without needing a second press. Moveable cannot accept
        // the press until its target has actually changed, and waitToChangeTarget()
        // resolves only from componentDidMount/componentDidUpdate — the wait is a
        // render long and there is NO synchronous path to shorten it.
        //
        // A fast click releases inside that gap. dragStart then replays a press
        // whose mouseup has already been and gone, so Moveable begins a drag that
        // nothing will ever end: the element follows the cursor, and the click that
        // finally stops it COMMITS the move to the document (#260). Silent, and the
        // user was only trying to select something.
        //
        // So cancel the handoff when the release wins the race. `mouseup`, not
        // `pointerup` — Gesto listens for mouse events. Capture phase, so a handler
        // that stops propagation cannot hide it from us. The guarded window is
        // complete: selectEnd runs inside the mousedown dispatch, so a release
        // cannot land before the listener exists. Measured at 40x CPU throttle
        // (the reporter's symptom is hardware-speed dependent): 22/24 clicks stuck
        // without this, 0/24 with it, deliberate held drags unaffected.
        //
        // Do NOT "simplify" this by making the target swap synchronous — that means
        // reaching into react-moveable's private _checkChangeTargets(). The real fix
        // is to stop replaying a stale press and start the drag from a live move
        // event instead; that is a rework of this gesture, not a tidy-up.
        //
        // And not at the resolve itself: Moveable reports the change before its
        // manager has settled, and the update that settles it UNSETS a drag begun
        // at the resolve — the gesture lived on with no drag state, so the
        // element never moved and every move threw "Cannot set properties of
        // null (setting 'dist')" — hence the wait below.
        let released = false
        const onMouseUp = () => { released = true }
        window.addEventListener('mouseup', onMouseUp, { capture: true, once: true })
        //
        // ...and TWO TIMER HOPS MORE. waitToChangeTarget resolves from the first
        // render that sees the new target, but croact then runs a second render
        // of Moveable from a setTimeout(0) (setState), and that pass still sees
        // the old state: it unsets every able, which nulls `state.dragInfo`
        // under the drag just begun while the gesture carries on, so every
        // mouse move threw "Cannot set properties of null (setting 'dist')" and
        // the press moved nothing. A timer queued from here fires after the one
        // already pending (measured: 0 hops = 12/12 runs throw, 1 hop = 0/12),
        // so the replay lands once Moveable has settled; the second hop is
        // margin for a pass that queues another. rAF would not do: it is not
        // ordered against timers (it passed 3 runs in 4, then failed).
        this.moveable.waitToChangeTarget().then(async () => { for (let i = 0; i < 2; i++) await new Promise<void>((r) => setTimeout(r, 0)) }).then(() => {
          window.removeEventListener('mouseup', onMouseUp, true)
          if (released) return
          // a press on a frame's child picked the frame (liftToFrame): the drag
          // belongs to the frame, not to the node under the pointer
          const at = e.inputEvent.target as Element
          const nodes = this.selectedNodes()
          const own = nodes.find((n) => n === at || n.contains(at)) ?? nodes[0]
          if (own) this.moveable.dragStart(e.inputEvent, own)
        })
      }
    })
  }

  // --- text editing -----------------------------------------------------------

  /**
   * Follow the selection inside an open editable and raise the formatting bar
   * over it. `selectionchange` fires on the DOCUMENT only — there is no
   * per-element event — so the listener lives for the length of the edit and
   * comes off when it commits.
   *
   * Deferred a frame because the selection reported DURING a command is the
   * one from before the DOM moved; reading it afterwards is what makes the
   * pressed states and the bar's position agree with what is on screen.
   */
  private watchSelection(inner: HTMLElement) {
    this.stopSelectionWatch?.()
    let queued = false
    const onChange = () => {
      if (queued) return
      queued = true
      requestAnimationFrame(() => {
        queued = false
        // the edit may have committed between the event and this frame
        if (!this.editing || !inner.isConnected || inner.contentEditable !== 'true') {
          hideFormatBar()
          return
        }
        syncFormatBar(inner)
      })
    }
    document.addEventListener('selectionchange', onChange)
    // the canvas can move under a live selection (a zoom, a pan, a remote edit)
    this.scroller.addEventListener('scroll', onChange, { passive: true })
    this.stopSelectionWatch = () => {
      document.removeEventListener('selectionchange', onChange)
      this.scroller.removeEventListener('scroll', onChange)
      this.stopSelectionWatch = null
      hideFormatBar()
    }
    onChange()
  }

  /** Open the inline editor for an element by id — the entry point for callers
   *  that have an id rather than a node (the context menu). A table opens its
   *  first cell, since a menu has no point to aim at. */
  editElement(id: string) {
    const node = this.surface?.querySelector<HTMLElement>(`[data-el-id="${CSS.escape(id)}"]`)
    if (!node) return
    if (node.classList.contains('bento-el-text')) { this.startTextEdit(node); return }
    const td = node.querySelector<HTMLElement>('td[data-c]')
    if (td) this.editCellFromTd(td)
  }

  startTextEdit(node: HTMLElement) {
    if (this.store.readOnly) return // live viewer — no inline editing
    if (this.editing === node) return
    this.commitTextEdit()
    const inner = node.querySelector<HTMLElement>('.bento-text-inner')
    if (!inner) return
    // fields ({{page}} etc.) and math ($…$) render RESOLVED; while editing,
    // show the raw source so the author edits the token, not the computed value
    const model = this.store.element(node.dataset.elId ?? '')
    // Remember that we swapped: on commit the resolved view has to be put back
    // even when the text did NOT change, and only a re-render can do that.
    this.editingShowedRaw = false
    if (inner.dataset.placeholder === '1') {
      // Clear the dimmed placeholder prompt before editing so the author types
      // immediately in the box's real colour, and leaving without typing puts
      // the placeholder back instead of committing its prompt text (#921).
      delete inner.dataset.placeholder
      inner.style.opacity = ''
      inner.innerHTML = ''
      this.editingShowedRaw = true
    } else if (model?.type === 'text' && typeof model.html === 'string' && /\{\{|\$|\\[([]/.test(model.html)) {
      // (`\(` and `\[` open formulas too, #540 — and an unrendered one wears the
      // editor's hint span, which must never be what the author edits)
      // SANITIZED, even though the point of the swap is to show what the model
      // holds. This is the only place raw model html reaches the live canvas —
      // the render path has always cleaned it — so without this, double-
      // clicking a text box in a deck someone sent you ran its script, and the
      // `{{`-or-`$` gate is no barrier at all: one literal dollar sign opens it.
      // Nothing is lost: the sanitizer unwraps tags and strips attributes, so a
      // {{page:2}} token and `$E=mc^2$` TeX source are plain text to it and
      // survive verbatim, which is the entire purpose of showing the raw html.
      inner.innerHTML = sanitizeHtml(model.html)
      this.editingShowedRaw = true
    } else if (model?.type === 'code' && typeof model.content === 'string') {
      // When editing code, we always treat the content as raw text to preserve formatting.
      inner.innerText = model.content
      this.editingShowedRaw = true
    }
    // An inline code run that ENDS a line (last thing in the box, or right
    // before a <br>) has no text position after it, so the caret can only sit
    // inside it and everything typed at the end of the line became code (#626).
    // The autoformat leaves a zero-width space after the code it makes; a box
    // opened later (saved, pasted, from a file) gets the same escape hatch
    // here. Commit strips every U+200B, so the saved html is unchanged.
    for (const code of inner.querySelectorAll('code')) {
      const next = code.nextSibling
      if (code.closest('pre') || (next && next.nodeName !== 'BR')) continue
      code.after(document.createTextNode('\u200b'))
    }
    this.editing = node
    this.editListeners?.abort()
    this.editListeners = new AbortController()
    const signal = this.editListeners.signal
    this.editingSlideId = this.store.slide.id
    this.openPlace(node.dataset.elId ?? '', model?.type === 'code' ? inner.innerText : readInner(inner), (model?.type === 'code' ? model.content : model?.type === 'text' ? model.html : '') ?? '')
    node.classList.add('bento-editing')
    inner.contentEditable = 'true'
    inner.focus()
    document.getSelection()?.selectAllChildren(inner)
    this.editAutoSelected = true // cleared by the first key or click (see the ` toggle)
    this.syncTargets()
    this.watchSelection(inner)
    this.onTextEditChange?.(node.dataset.elId)
    inner.addEventListener('mousedown', () => { this.editAutoSelected = false }, { signal })

    inner.addEventListener('keydown', (ev) => {
      ev.stopPropagation() // keep global shortcuts (Delete, arrows…) away
      if (ev.key === 'Escape') {
        ev.preventDefault()
        this.commitTextEdit()
        return
      }
      // Tab / Shift+Tab in a bullet indents / outdents it (listindent.ts);
      // anywhere else Tab does what it always did
      if (ev.key === 'Tab' && !ev.metaKey && !ev.ctrlKey && !ev.altKey) {
        const sel = document.getSelection()
        const range = sel?.rangeCount ? sel.getRangeAt(0) : null
        if (range && inList(inner, range)) {
          ev.preventDefault()
          shiftList(inner, range, ev.shiftKey ? -1 : 1, true)
          return
        }
      }
      // ` on a selection wraps each selected line as code (on code: unwraps);
      // with nothing selected it types a backtick as usual (codefence.ts).
      // Not on the select-all that entering the box makes: typing ``` there
      // replaces the text, it does not wrap it — only a selection the author
      // made (drag, shift-arrows, ⌘A) is a request to wrap.
      const autoSelected = this.editAutoSelected
      this.editAutoSelected = false
      if (ev.key === '`' && !autoSelected && !ev.metaKey && !ev.ctrlKey && !ev.altKey && toggleCodeOnSelection(inner)) {
        ev.preventDefault()
        return
      }
      // inline markup: ⌘/Ctrl+B/I/U toggle bold/italic/underline on the
      // selection (sanitize keeps b/i/u/strong/em, so it round-trips)
      if (ev.metaKey || ev.ctrlKey) {
        // ⌘Z right after a markdown conversion restores the literal markers;
        // otherwise the browser's native contentEditable undo runs
        if (ev.key.toLowerCase() === 'z' && !ev.shiftKey) {
          if (undoAutoformat() || undoIndent(inner)) ev.preventDefault()
          return
        }
        const cmd = { b: 'bold', i: 'italic', u: 'underline' }[ev.key.toLowerCase()]
        if (cmd) {
          ev.preventDefault()
          execFormat(cmd)
        }
      }
    }, { signal })
    // markdown affordances: **bold** / *italic* / `code` / ~~strike~~ / "- "
    // collapse as you type (⌘Z reverts, backslash escapes); pasted plain
    // text converts the same patterns
    inner.addEventListener('beforeinput', (ev) => {
      // Enter finishes a typed URL the way a space does
      if (ev.inputType === 'insertParagraph' && enterInEmptyNested(inner)) { ev.preventDefault(); return }
      if (ev.inputType === 'insertParagraph' || ev.inputType === 'insertLineBreak') autolinkAtCaret(false)
    }, { signal })
    inner.addEventListener('input', () => {
      if (!autoformatAtCaret()) clearAutoformat()
      // Shrink text on overflow: the text fits while it is typed (DOM only;
      // the commit refits in the model)
      const live = this.store.element(node.dataset.elId ?? '')
      if (live?.type === 'text' && autofitActive(live)) previewAutofit(node, inner, live, this.store.doc)
    }, { signal })
    inner.addEventListener('paste', (ev) => {
      // formatting travels: the clipboard's html flavour, through the one
      // sanitizer (editor/paste.ts); plain text keeps its markdown conversion
      const rich = clipboardToHtml(ev.clipboardData)
      if (rich) { ev.preventDefault(); document.execCommand('insertHTML', false, rich); return }
      const text = ev.clipboardData?.getData('text/plain')
      if (!text) return
      ev.preventDefault()
      document.execCommand('insertHTML', false, sanitizeHtml(markdownToHtml(text)))
    }, { signal })
    inner.addEventListener('blur', () => this.commitTextEdit(), { once: true, signal })
  }

  /** collaborator presence: notified when text editing starts/stops */
  onTextEditChange: ((elId: string | undefined) => void) | null = null

  commitTextEdit() {
    // Ahead of every early return below, and ahead of the delegation to
    // commitCellEdit: a watcher left running would keep the formatting bar up
    // over a box that is no longer being edited.
    this.stopSelectionWatch?.()
    const node = this.editing
    if (!node) return
    if (this.editingCell) { this.commitCellEdit(node); return }
    const slideId = this.editingSlideId
    this.editListeners?.abort()
    this.editListeners = null
    this.editing = null
    this.editingSlideId = null
    this.onTextEditChange?.(undefined)
    const inner = node.querySelector<HTMLElement>('.bento-text-inner')
    const id = node.dataset.elId
    node.classList.remove('bento-editing')
    if (!inner || !id) return
    inner.contentEditable = 'false'
    const open = this.open
    this.open = null
    const el = this.store.doc.slides
      .find((slide) => slide.id === slideId)
      ?.elements.find((element) => element.id === id)
    // others wrote in it, or took it away, while it was open
    if (open && this.meanwhile(open, el, inner)) { this.flushPendingRender(); return }
    // For code, we care about the raw innerText
    const text = inner.innerText
    const html = readInner(inner)
    const cs = getComputedStyle(node)
    const chromeY = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0)
      + (parseFloat(cs.borderTopWidth) || 0) + (parseFloat(cs.borderBottomWidth) || 0)
    const grownH = Math.max(parseFloat(node.style.height) || 0, inner.scrollHeight + chromeY)
    // a closed ``` fence: the text box becomes (or splits around) a Code element
    if (el && el.type === 'text') {
      const parts = splitFences(text)
      if (parts.some((p) => p.kind === 'code')) {
        this.commitFences(el, slideId, node, inner, parts)
        this.flushPendingRender()
        return
      }
    }
    // a box that shrinks its text to fit never grows to fit it (autofit.ts)
    const fitted = el?.type === 'text' && autofitActive(el)
    if (el && el.type === 'text' && (el.html !== html || (!fitted && grownH > el.h))) {
      this.store.commit(() => {
        el.html = html
        if (!fitted && grownH > el.h) el.h = Math.ceil(grownH)
      })
    } else if (el && el.type === 'code' && (el.content !== text || grownH > el.h)) {
      this.store.commit(() => {
        el.content = text
        if (grownH > el.h) el.h = Math.ceil(grownH)
      })
    } else if (this.editingShowedRaw || inner.dataset.autofitPreview) {
      // Nothing changed, so there is no commit to re-render off the back of —
      // but startTextEdit replaced the rendered formula (or {{page}} field)
      // with its raw source, and that raw source is still on screen. Editing a
      // formula and changing nothing left `$$x = \\frac{…}$$` sitting on the
      // slide until some unrelated event happened to repaint. Put the resolved
      // view back.
      this.editingShowedRaw = false
      this.render()
    } else {
      this.syncTargets()
    }
    this.flushPendingRender()
  }

  private openPlace(id: string, text: string, said: string, table?: OpenTable, cell?: [row: string, column: string]) {
    const was = openAt(this.store.doc, this.store.slide.id, id)
    this.open = was ? { doc: this.store.doc.docId, was, type: this.store.element(id)?.type ?? '', text, said, table, cell } : null
  }

  /** The deck changed under an open box or cell. */
  private followOpen(o = this.open) {
    if (!o) return
    const [slide, id] = o.was.node.split('\u001f')
    o.was = openAt(this.store.doc, slide, id) ?? o.was
    const el = this.store.doc.slides.find((s) => s.id === slide)?.elements.find((e) => e.id === id)
    if (el?.type === 'table') o.table?.is(grid(el.rows), tell.parts(o.was.node, 'rows'))
  }

  /**
   * An open box is left that says something else in the deck by now, or is not there: what was typed is made in what stands, shown in
   * `inner` and so committed like any text; with nowhere to go it is for the notice. True: then there is nothing to commit.
   */
  private meanwhile(o: OpenEdit, el: SlideElement | undefined, inner: HTMLElement): boolean {
    if (o.doc !== this.store.doc.docId) return true // another deck is in this window
    const code = o.type === 'code', now = el?.type !== o.type ? undefined : el.type === 'code' ? el.content : el.type === 'text' ? el.html : undefined
    if (now === o.said) return false
    const typed = code ? inner.innerText : readInner(inner)
    if (now === undefined) {
      const wrote = code ? [{ k: 'content', v: typedIn(o.text, typed).join('\n') }] : typedIn(o.text, typed).map((v) => ({ v }))
      tell.gone(leftOut(this.store.doc, o.was, wrote, (x) => { x[code ? 'content' : 'html'] = typed }))
      this.editingShowedRaw = false
      return true
    }
    const next = mergeHeld(o.text, typed, now ?? '', code ? '\n' : ' ') ?? typed
    if (code) inner.innerText = next; else inner.innerHTML = sanitizeHtml(next)
    this.editingShowedRaw = true
    return false
  }

  /** Replace a text box holding a closed ``` fence with its parts — text, code,
   *  text — in one undoable commit, and select the code. */
  private commitFences(el: TextElement, slideId: string | null, node: HTMLElement, inner: HTMLElement, parts: FencePart[]) {
    const slide = this.store.doc.slides.find((s) => s.id === slideId)
    if (!slide) return
    const frames = this.measureFenceParts(el, node, inner, parts) ?? estimatedFrames(el, parts)
    let made: SlideElement[] = []
    this.store.commit(() => {
      const at = slide.elements.findIndex((e) => e.id === el.id)
      if (at < 0) return
      made = fencedElements(el, parts, frames)
      slide.elements.splice(at, 1, ...made)
    })
    const code = made.find((e) => e.type === 'code')
    if (code && slide.id === this.store.slide?.id) this.store.select([code.id])
  }

  /**
   * Where each fence part sat in the box just edited, in slide units, read off
   * the rendered lines — so the split parts land where the author saw them —
   * with each text part's html (its formatting kept). null when the rendered
   * lines do not line up with the parsed parts, or the box is rotated; the
   * caller then estimates from line counts.
   */
  private measureFenceParts(el: TextElement, node: HTMLElement, inner: HTMLElement, parts: FencePart[]): PartFrame[] | null {
    if (el.rotation) return null
    const nodeRect = node.getBoundingClientRect()
    const scale = nodeRect.width / el.w
    if (!scale || !Number.isFinite(scale)) return null
    const isBlock = (n: Node) => n instanceof Element && /^(DIV|P|LI|H1|H2)$/.test(n.tagName)
    // the line box holding a text node: its block under `inner`, else itself
    const lineBox = (n: Node): Node => {
      let b = n
      while (b.parentNode && b.parentNode !== inner) b = b.parentNode
      return isBlock(b) ? b : n
    }
    const fences: Node[] = []
    const walker = document.createTreeWalker(inner, NodeFilter.SHOW_TEXT)
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (/^[ \t ]*```[\w+#.-]*[ \t ]*$/.test((n as Text).data.replace(/​/g, ''))) fences.push(lineBox(n))
    }
    const codeCount = parts.filter((p) => p.kind === 'code').length
    if (fences.length !== codeCount * 2) return null
    const rectOf = (n: Node) => {
      if (n instanceof Element) return n.getBoundingClientRect()
      const r = document.createRange()
      r.selectNodeContents(n)
      return r.getBoundingClientRect()
    }
    const all = document.createRange()
    all.selectNodeContents(inner)
    const contentBottom = all.getBoundingClientRect().bottom
    // the html between two boundaries (null = the start/end of the box)
    const htmlBetween = (after: Node | null, before: Node | null): string => {
      const r = document.createRange()
      if (after) r.setStartAfter(after); else r.setStart(inner, 0)
      if (before) r.setEndBefore(before); else r.setEnd(inner, inner.childNodes.length)
      const box = document.createElement('div')
      box.append(r.cloneContents())
      const edge = /^(?:\s|<br\s*\/?>|<div>(?:\s|<br\s*\/?>)*<\/div>)+|(?:\s|<br\s*\/?>|<div>(?:\s|<br\s*\/?>)*<\/div>)+$/g
      return bulletsToLists(sanitizeHtml(stripMarkerEscapes(box.innerHTML.replace(/​/g, '')))).replace(edge, '')
    }
    const minH = Math.ceil(el.fontSize * (el.lineHeight || 1.2))
    // Heights are measured; positions are re-stacked from the box top, each part
    // right under the last: the ``` lines are gone, and leaving their two lines
    // of space around every code part reads as a hole in the slide.
    const gap = Math.round(el.fontSize * 0.4)
    const frames: PartFrame[] = []
    let prevClose: Node | null = null
    let segTop = nodeRect.top // screen y where the current text segment starts
    let y = el.y
    const place = (h: number, html?: string) => {
      frames.push({ y: Math.round(y), h: Math.max(minH, Math.round(h)), ...(html !== undefined ? { html } : {}) })
      y += Math.max(minH, Math.round(h)) + gap
    }
    for (let i = 0; i <= codeCount; i++) {
      const open = fences[i * 2] ?? null
      const html = htmlBetween(prevClose, open)
      // a text segment exists as a part only when it holds visible text
      if (html.replace(/<[^>]*>/g, '').replace(/&nbsp;| /g, ' ').trim()) {
        const bottom = open ? rectOf(open).top : contentBottom
        place((bottom - segTop) / scale, html)
      }
      if (!open) break
      const close = fences[i * 2 + 1]
      // the code's own lines: below the opening ``` line, above the closing one
      place((rectOf(close).top - rectOf(open).bottom) / scale)
      prevClose = close
      segTop = rectOf(close).bottom
    }
    return frames.length === parts.length ? frames : null
  }

  /** Run a repaint that was deferred while an inline edit was in progress (a
   *  remote op that arrived mid-edit). No-op when nothing is pending. Runs
   *  after the commit above, so the repaint reflects the merged model. */
  private flushPendingRender() {
    if (this.pendingRender) { this.pendingRender = false; this.render() }
  }

  // --- table cell editing -----------------------------------------------------

  /** Enter cell editing from a clicked/dbl-clicked <td> (re-queries fresh). */
  private editCellFromTd(td: HTMLElement) {
    const tableNode = td.closest<HTMLElement>('.bento-el-table')
    const id = tableNode?.dataset.elId
    if (!id) return
    this.editCellAt(id, Number(td.dataset.r), Number(td.dataset.c))
  }

  /** Commit any current edit, then edit cell (r,c) of table `id`. */
  private editCellAt(id: string, r: number, c: number) {
    if (this.store.readOnly) return // live viewer — no inline editing
    this.commitTextEdit()
    const td = this.surface?.querySelector<HTMLElement>(
      `[data-el-id="${CSS.escape(id)}"] td[data-r="${r}"][data-c="${c}"]`)
    if (!td) return
    const node = td.closest<HTMLElement>('.bento-el-table')
    const inner = td.querySelector<HTMLElement>('.bento-cell-inner')
    if (!node || !inner) return
    this.editing = node
    this.editListeners?.abort()
    this.editListeners = new AbortController()
    const signal = this.editListeners.signal
    this.editingSlideId = this.store.slide.id
    this.editingCell = { r, c }
    const model = this.store.element(id)
    if (model?.type === 'table') {
      const table = new OpenTable(grid(model.rows), tell.parts(`${this.store.slide.id}\u001f${id}`, 'rows'))
      this.openPlace(id, readCell(inner), model.rows[r]?.cells[c]?.html ?? '', table, table.at(r, c))
    }
    node.classList.add('bento-editing')
    inner.contentEditable = 'true'
    inner.focus()
    document.getSelection()?.selectAllChildren(inner)
    this.syncTargets()
    this.watchSelection(inner)
    this.onTextEditChange?.(id)

    inner.addEventListener('keydown', (ev) => {
      ev.stopPropagation()
      if (ev.key === 'Escape') { ev.preventDefault(); this.commitTextEdit(); return }
      if (ev.key === 'Tab') { ev.preventDefault(); this.moveCell(ev.shiftKey ? -1 : 1, 'cell'); return }
      if (ev.key === 'Enter' && !ev.shiftKey) { ev.preventDefault(); this.moveCell(1, 'row'); return }
      if (ev.metaKey || ev.ctrlKey) {
        if (ev.key.toLowerCase() === 'z' && !ev.shiftKey) { if (undoAutoformat()) ev.preventDefault(); return }
        const cmd = { b: 'bold', i: 'italic', u: 'underline' }[ev.key.toLowerCase()]
        if (cmd) { ev.preventDefault(); execFormat(cmd) }
      }
    }, { signal })
    inner.addEventListener('input', () => { if (!autoformatAtCaret()) clearAutoformat() }, { signal })
    inner.addEventListener('paste', (ev) => {
      // formatting travels: the clipboard's html flavour, through the one
      // sanitizer (editor/paste.ts); plain text keeps its markdown conversion
      const rich = clipboardToHtml(ev.clipboardData)
      if (rich) { ev.preventDefault(); document.execCommand('insertHTML', false, rich); return }
      const text = ev.clipboardData?.getData('text/plain')
      if (!text) return
      ev.preventDefault()
      document.execCommand('insertHTML', false, sanitizeHtml(markdownToHtml(text)))
    }, { signal })
    inner.addEventListener('blur', () => this.commitTextEdit(), { once: true, signal })
  }

  private commitCellEdit(node: HTMLElement) {
    const cell = this.editingCell!
    const id = node.dataset.elId
    const slideId = this.editingSlideId
    this.editListeners?.abort()
    this.editListeners = null
    this.editing = null
    this.editingSlideId = null
    this.editingCell = null
    this.onTextEditChange?.(undefined)
    node.classList.remove('bento-editing')
    const inner = node.querySelector<HTMLElement>(
      `td[data-r="${cell.r}"][data-c="${cell.c}"] .bento-cell-inner`)
    if (!inner || !id) return
    inner.contentEditable = 'false'
    const typed = readCell(inner), open = this.open
    this.open = null
    const html = open ? this.cellMeanwhile(open, slideId, id, typed) : undefined, at = open && this.cellAt(open)
    if (html !== undefined && at) this.store.commit(() => { this.cellOf(slideId, id, at)!.html = html })
    else this.syncTargets()
    this.flushPendingRender()
  }

  private cellOf(slideId: string | null, id: string, at: { r: number; c: number } | undefined): TableCell | undefined {
    const el = this.store.doc.slides.find((s) => s.id === slideId)?.elements.find((e) => e.id === id)
    return el?.type === 'table' && at ? el.rows[at.r]?.cells[at.c] : undefined
  }
  /** Where the open cell is now: others may have put rows in above it, or moved it. */
  private cellAt(o: OpenEdit): { r: number; c: number } | undefined {
    this.followOpen(o)
    return o.cell && o.table?.find(o.cell)
  }

  /** What to write in that cell, if anything. What was typed in one that is gone, or that says something of somebody else's now, is for the notice. */
  private cellMeanwhile(o: OpenEdit, slideId: string | null, id: string, typed: string): string | undefined {
    if (o.doc !== this.store.doc.docId) return undefined // another deck is in this window
    const at = this.cellAt(o), cell = this.cellOf(slideId, id, at)
    if (!cell) {
      const old = o.was.slide.elements.find((e) => e.id === id)
      tell.gone(leftOut(this.store.doc, o.was, typedIn(o.text, typed).map((v) => ({ k: 'rows', v })), (x) => {
        const to = old?.type === 'table' ? (x as unknown as TableElement).rows[at?.r ?? -1]?.cells[at?.c ?? -1] : undefined
        if (to) to.html = typed
      }))
      return undefined
    }
    const next = cell.html === o.said ? typed : mergeHeld(o.text, typed, cell.html)
    if (next !== null) return next === cell.html ? undefined : sanitizeHtml(next)
    const find = (): TableCell | undefined => this.cellOf(slideId, id, this.cellAt(o))
    tell.held({ node: o.was.node, k: 'rows', part: `open ${o.cell!.join(' ')}`, mine: typed, theirs: cell.html, now: () => find()?.html, back: () => this.store.commit(() => { const c = find(); if (c) c.html = typed }) })
    return undefined
  }

  /** Tab/Enter navigation between cells; Tab off the last cell appends a row. */
  private moveCell(dir: 1 | -1, mode: 'cell' | 'row') {
    const cur = this.editingCell
    const id = this.editing?.dataset.elId
    if (!cur || !id) return
    const el = this.store.element(id)
    if (!el || el.type !== 'table') return
    const nCols = el.columns.length
    const nRows = el.rows.length
    // (the table may have other rows by now than the one on the screen)
    const at = this.open && this.cellAt(this.open)
    if (this.open && !at) { this.commitTextEdit(); return }
    let { r, c } = at || cur
    if (mode === 'row') {
      if (r + dir < 0 || r + dir >= nRows) { this.commitTextEdit(); return }
      r += dir
    } else {
      const idx = r * nCols + c + dir
      if (idx < 0) { this.commitTextEdit(); return }
      if (idx >= nRows * nCols) {
        this.commitTextEdit()
        this.store.commit(() => {
          const tb = this.store.element(id) as TableElement
          tb.rows.push({ cells: tb.columns.map(() => ({ html: '' })) })
        })
        this.editCellAt(id, nRows, 0)
        return
      }
      r = Math.floor(idx / nCols)
      c = idx % nCols
    }
    this.editCellAt(id, r, c)
  }

  get isEditingText() {
    return !!this.editing
  }

  /** The panel's Indent / Outdent: the bullets under the caret while a text
   *  box is open, else the whole selected text box as one undo step. */
  indentList(dir: 1 | -1): boolean {
    if (this.editing && !this.editingCell) {
      const inner = this.editing.querySelector<HTMLElement>('.bento-text-inner')
      const sel = document.getSelection()
      if (!inner || !sel?.rangeCount) return false
      return shiftList(inner, sel.getRangeAt(0), dir, true)
    }
    const el = this.store.selectedElements
    if (el.length !== 1 || el[0].type !== 'text') return false
    const html = shiftListHtml(el[0].html, dir)
    if (html === null) return false
    const id = el[0].id
    this.store.commit(() => { const e = this.store.element(id); if (e?.type === 'text') e.html = html })
    return true
  }

  /** The element node whose text is open for editing, if any. Callers that run
   *  on a PRESS need this: the press itself blurs the caret and commits, so by
   *  the event after it the answer has already changed. */
  get editingNode(): HTMLElement | null {
    return this.editing
  }

  get isDrawing() {
    return !!this.drawOverlay
  }

  /** Arm a draw tool: line/curve/connector drag start→end (click = default);
   *  'free' captures the pointer trail; 'poly' click-places vertices — click
   *  near the first point (or double-click) to close the shape. Connector ends
   *  SNAP to visible anchor points (side midpoints + centre) on the element
   *  under the cursor and anchor there (auto-reroute afterwards). Esc cancels. */
  armDraw(kind: DrawKind) {
    this.cancelDraw()
    const { width, height } = this.store.doc.size
    const ov = document.createElement('div')
    ov.style.cssText = `position:absolute;left:0;top:0;width:${width}px;height:${height}px;z-index:60;cursor:crosshair`
    const svg = document.createElementNS(SVG_NS, 'svg')
    svg.setAttribute('viewBox', `0 0 ${width} ${height}`)
    svg.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;overflow:visible;pointer-events:none'
    const preview = document.createElementNS(SVG_NS, 'path')
    preview.setAttribute('fill', 'none')
    preview.setAttribute('stroke', '#2f6df6')
    const dots = document.createElementNS(SVG_NS, 'g')
    svg.append(preview, dots)
    ov.appendChild(svg)
    this.scaleHost.appendChild(ov)
    this.drawOverlay = ov
    const k = () => 1 / this.scale
    const toSlide = (ev: MouseEvent) => {
      const r = this.scaleHost.getBoundingClientRect()
      return { x: (ev.clientX - r.left) / this.scale, y: (ev.clientY - r.top) / this.scale }
    }
    const setPreview = (d: string) => {
      preview.setAttribute('stroke-width', String(3 * k()))
      preview.setAttribute('stroke-dasharray', `${6 * k()} ${4 * k()}`)
      preview.setAttribute('d', d)
    }
    type Pt = { x: number; y: number }
    type Snap = { el: string; side: 'auto' | 'top' | 'right' | 'bottom' | 'left'; pt: Pt } | null
    const anchorsFor = (id: string) =>
      boxAnchors(this.store.slide.elements.find((x) => x.id === id)!)
    // visible anchor points on the element under the cursor (connector tool)
    const showAnchors = (p: Pt | null) => {
      dots.innerHTML = ''
      if ((kind !== 'connector' && kind !== 'curve-connector') || !p) return
      const id = this.elementAt(p, 12 * Math.max(k(), 1))
      if (!id) return
      for (const a of anchorsFor(id)) {
        const c = document.createElementNS(SVG_NS, 'circle')
        c.setAttribute('cx', String(a.pt.x))
        c.setAttribute('cy', String(a.pt.y))
        c.setAttribute('r', String(5 * k()))
        c.setAttribute('fill', '#2f6df6')
        c.setAttribute('stroke', '#fff')
        c.setAttribute('stroke-width', String(1.5 * k()))
        dots.appendChild(c)
      }
    }
    const snap = (p: Pt): { a: Snap; pt: Pt } => {
      if (kind !== 'connector' && kind !== 'curve-connector') return { a: null, pt: p }
      const id = this.elementAt(p, 12 * Math.max(k(), 1))
      if (!id) return { a: null, pt: p }
      const near = nearestAnchor(anchorsFor(id), p, 30 * Math.max(k(), 1))
      return near
        ? { a: { el: id, side: near.side, pt: near.pt }, pt: near.pt }
        : { a: { el: id, side: 'auto', pt: p }, pt: p }
    }

    if (kind === 'poly') {
      const verts: Pt[] = []
      const redraw = (cur?: Pt) => {
        if (!verts.length) return setPreview('')
        let d = `M ${verts[0].x} ${verts[0].y}` + verts.slice(1).map((v) => ` L ${v.x} ${v.y}`).join('')
        if (cur) d += ` L ${cur.x} ${cur.y}`
        setPreview(d)
      }
      const finish = () => {
        if (verts.length >= 3) {
          const el = defaultShape('path', { fill: this.store.doc.theme.accent, stroke: 'transparent', strokeWidth: 0 }) as ShapeElement
          setPathAnchors(el, verts, { closed: true, straight: true })
          this.insert(el)
        }
        this.cancelDraw()
      }
      ov.addEventListener('mousedown', (ev: MouseEvent) => {
        ev.preventDefault()
        ev.stopPropagation()
        const p = toSlide(ev)
        if (verts.length >= 3 && Math.hypot(p.x - verts[0].x, p.y - verts[0].y) < 16 * Math.max(k(), 1)) return finish()
        verts.push(p)
        redraw(p)
      })
      ov.addEventListener('mousemove', (ev: MouseEvent) => redraw(toSlide(ev)))
      ov.addEventListener('dblclick', (ev: MouseEvent) => { ev.preventDefault(); finish() })
      return
    }

    if (kind === 'pen') {
      // The Pen, Figma's: click places a corner; click-drag pulls out a smooth
      // point's handles (symmetric; Alt breaks them); click the first point,
      // or Enter with 3+ points, closes; Enter (fewer) or Esc finishes an open
      // path; Backspace takes back the last point.
      const nodes: BezNode[] = []
      let cursor: Pt | null = null
      const near = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y) < 10 * Math.max(k(), 1)
      const redraw = () => {
        dots.innerHTML = ''
        if (!nodes.length) return setPreview('')
        const ghost = cursor && !near(cursor, nodes[nodes.length - 1].p) ? [...nodes, { p: cursor }] : nodes
        setPreview(serializeBezier(ghost, false))
        for (const n of nodes) {
          for (const h of [n.in, n.out]) {
            if (!h) continue
            const l = document.createElementNS(SVG_NS, 'line')
            l.setAttribute('x1', String(n.p.x)); l.setAttribute('y1', String(n.p.y)); l.setAttribute('x2', String(h.x)); l.setAttribute('y2', String(h.y))
            l.setAttribute('stroke', '#2f6df6'); l.setAttribute('stroke-width', String(1 * k()))
            const c = document.createElementNS(SVG_NS, 'circle')
            c.setAttribute('cx', String(h.x)); c.setAttribute('cy', String(h.y)); c.setAttribute('r', String(3 * k())); c.setAttribute('fill', '#2f6df6')
            dots.append(l, c)
          }
          const c = document.createElementNS(SVG_NS, 'circle')
          c.setAttribute('cx', String(n.p.x)); c.setAttribute('cy', String(n.p.y)); c.setAttribute('r', String(4 * k()))
          c.setAttribute('fill', '#fff'); c.setAttribute('stroke', '#2f6df6'); c.setAttribute('stroke-width', String(1.5 * k()))
          dots.appendChild(c)
        }
      }
      const finish = (closed: boolean) => {
        if (nodes.length >= (closed ? 3 : 2)) {
          const pts = nodes.flatMap((n) => [n.p, n.in, n.out].filter(Boolean) as Pt[])
          const minX = Math.min(...pts.map((q) => q.x)), minY = Math.min(...pts.map((q) => q.y))
          const w = Math.max(Math.max(...pts.map((q) => q.x)) - minX, 1), h = Math.max(Math.max(...pts.map((q) => q.y)) - minY, 1)
          const rel = (q?: Pt) => (q ? { x: q.x - minX, y: q.y - minY } : undefined)
          const el = defaultShape('path', closed
            ? { fill: this.store.doc.theme.accent, stroke: 'transparent', strokeWidth: 0 }
            : { fill: 'transparent', stroke: readableInk(this.store.slide.background), strokeWidth: 3 }) as ShapeElement
          Object.assign(el, { x: minX, y: minY, w, h, pathBox: [0, 0, w, h], d: serializeBezier(nodes.map((n) => ({ ...n, p: rel(n.p)!, in: rel(n.in), out: rel(n.out) })), closed) })
          this.insert(el)
        }
        this.cancelDraw()
      }
      ov.addEventListener('mousedown', (down: MouseEvent) => {
        down.preventDefault()
        down.stopPropagation()
        const p = toSlide(down)
        if (nodes.length >= 2 && near(p, nodes[0].p)) return finish(true)
        const node: BezNode = { p, corner: true }
        nodes.push(node)
        let broken = false
        const move = (e: MouseEvent) => {
          const q = toSlide(e)
          if (node.out || Math.hypot(q.x - p.x, q.y - p.y) > 3 * Math.max(k(), 1)) {
            node.out = q
            node.corner = e.altKey || broken
            if (e.altKey) broken = true // Alt breaks the pair: the in-handle stays where it was
            if (!broken) node.in = { x: 2 * p.x - q.x, y: 2 * p.y - q.y }
          }
          cursor = q
          redraw()
        }
        const up = () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up) }
        window.addEventListener('mousemove', move)
        window.addEventListener('mouseup', up)
        redraw()
      })
      ov.addEventListener('mousemove', (ev: MouseEvent) => { if (!(ev.buttons & 1)) { cursor = toSlide(ev); redraw() } })
      this.drawKeys = (ev: KeyboardEvent) => {
        if (ev.key === 'Enter') finish(nodes.length >= 3)
        else if (ev.key === 'Escape') finish(false)
        else if (ev.key === 'Backspace' || ev.key === 'Delete') { nodes.pop(); redraw() }
        else return
        ev.preventDefault()
        ev.stopPropagation()
      }
      window.addEventListener('keydown', this.drawKeys, true)
      return
    }

    if (kind === 'free') {
      ov.addEventListener('mousedown', (down: MouseEvent) => {
        down.preventDefault()
        down.stopPropagation()
        const raw: Pt[] = [toSlide(down)]
        const move = (e: MouseEvent) => {
          raw.push(toSlide(e))
          setPreview('M ' + raw.map((p) => `${p.x} ${p.y}`).join(' L '))
        }
        const up = () => {
          window.removeEventListener('mousemove', move)
          window.removeEventListener('mouseup', up)
          const pts = simplifyPoints(raw, 3)
          if (pts.length >= 2) {
            const el = defaultShape('path', { fill: 'transparent', stroke: readableInk(this.store.slide.background), strokeWidth: 3 }) as ShapeElement
            setPathAnchors(el, pts.length > 2 ? pts : [pts[0], { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 }, pts[1]])
            this.insert(el)
          }
          this.cancelDraw()
        }
        window.addEventListener('mousemove', move)
        window.addEventListener('mouseup', up)
      })
      return
    }

    // line / curve / connector: drag start → end
    ov.addEventListener('mousemove', (ev: MouseEvent) => {
      if (!(ev.buttons & 1)) showAnchors(toSlide(ev))
    })
    ov.addEventListener('mousedown', (down: MouseEvent) => {
      down.preventDefault()
      down.stopPropagation()
      const s0 = snap(toSlide(down))
      const start = s0.pt
      const move = (e: MouseEvent) => {
        const p = toSlide(e)
        const sn = snap(p)
        showAnchors(p)
        setPreview(kind === 'path' || kind === 'curve-connector' ? this.curveBowD(start, sn.pt) : `M ${start.x} ${start.y} L ${sn.pt.x} ${sn.pt.y}`)
      }
      const up = (e: MouseEvent) => {
        window.removeEventListener('mousemove', move)
        window.removeEventListener('mouseup', up)
        const sn = snap(toSlide(e))
        const short = Math.hypot(sn.pt.x - start.x, sn.pt.y - start.y) < 8
        const end = short ? { x: start.x + 320, y: start.y } : sn.pt
        this.createDrawn(kind, start, end, s0.a ?? undefined, short ? undefined : sn.a ?? undefined)
        this.cancelDraw()
      }
      window.addEventListener('mousemove', move)
      window.addEventListener('mouseup', up)
    })
  }

  /** The Select-only tool (S): drags only ever select — from on top of an
   *  element too — and nothing moves; the selection's handles still resize and
   *  rotate. Moving is the Move tool's (V). */
  marqueeOnly = false
  setMarqueeOnly(on: boolean) {
    this.marqueeOnly = on
    this.moveable.draggable = !on
    this.selecto.selectFromInside = on
    this.wrap.classList.toggle('ed-marquee-tool', on)
  }

  /** Called when an armed draw or place tool stands down (placed, Esc, V). */
  onToolEnd: (() => void) | null = null

  cancelDraw() {
    const was = !!this.drawOverlay
    this.drawOverlay?.remove()
    this.drawOverlay = null
    if (this.drawKeys) window.removeEventListener('keydown', this.drawKeys, true)
    this.drawKeys = null
    if (was) this.onToolEnd?.()
  }

  /** Arm a box tool (R, O, F, T): a drag draws the element at the dragged
   *  size, a click drops the default one centred on the click. Esc or V
   *  stands it down. A gesture that starts inside frame `into` puts the
   *  element in that frame (the frame places it, at the slot its default
   *  position reads as): a drag gives it the dragged size, a click the
   *  default held to the room the frame has left (layout.ts roomIn). */
  armPlace(make: () => SlideElement, edit = false, into?: string) {
    this.cancelDraw()
    const { width, height } = this.store.doc.size
    const ov = document.createElement('div')
    ov.className = 'ed-place'
    ov.style.cssText = `position:absolute;left:0;top:0;width:${width}px;height:${height}px;z-index:60;cursor:crosshair`
    const box = document.createElement('div')
    box.style.cssText = 'position:absolute;border:1px dashed #2f6df6;display:none;pointer-events:none'
    ov.appendChild(box)
    this.scaleHost.appendChild(ov)
    this.drawOverlay = ov
    const toSlide = (ev: MouseEvent) => {
      const r = this.scaleHost.getBoundingClientRect()
      return { x: (ev.clientX - r.left) / this.scale, y: (ev.clientY - r.top) / this.scale }
    }
    ov.addEventListener('mousedown', (down: MouseEvent) => {
      if (down.button !== 0) return
      down.preventDefault()
      down.stopPropagation()
      const a = toSlide(down)
      let b = a
      const move = (ev: MouseEvent) => {
        b = toSlide(ev)
        Object.assign(box.style, { display: 'block', left: `${Math.min(a.x, b.x)}px`, top: `${Math.min(a.y, b.y)}px`, width: `${Math.abs(b.x - a.x)}px`, height: `${Math.abs(b.y - a.y)}px` })
      }
      const up = () => {
        window.removeEventListener('mousemove', move, true)
        window.removeEventListener('mouseup', up, true)
        const el = make()
        const f = into ? this.store.element(into) : undefined
        const inF = isFrame(f) && a.x >= f.x && a.x <= f.x + f.w && a.y >= f.y && a.y <= f.y + f.h
        // a drag shorter than a few screen px was a click
        if (Math.max(Math.abs(b.x - a.x), Math.abs(b.y - a.y)) * this.scale > 4) {
          if (!inF) { el.x = Math.round(Math.min(a.x, b.x)); el.y = Math.round(Math.min(a.y, b.y)) }
          el.w = Math.max(1, Math.round(Math.abs(b.x - a.x)))
          if (el.type !== 'text') el.h = Math.max(1, Math.round(Math.abs(b.y - a.y))) // a text box sizes its own height
        } else if (inF) {
          const room = roomIn(this.store.slide, f)
          el.w = Math.min(el.w, Math.floor(room.w)); el.h = Math.min(el.h, Math.floor(room.h))
        } else {
          el.x = Math.round(a.x - el.w / 2); el.y = Math.round(a.y - el.h / 2)
        }
        if (inF) el.parentId = f.id
        this.cancelDraw()
        this.insert(el, edit)
      }
      window.addEventListener('mousemove', move, true)
      window.addEventListener('mouseup', up, true)
    })
  }

  /** SVG path 'd' for a gentle bow between two points (curve preview + default). */
  private curveBowD(a: { x: number; y: number }, b: { x: number; y: number }): string {
    const mx = (a.x + b.x) / 2
    const my = (a.y + b.y) / 2
    const dx = b.x - a.x
    const dy = b.y - a.y
    const len = Math.hypot(dx, dy) || 1
    const off = len * 0.2
    return `M ${a.x} ${a.y} Q ${mx - (dy / len) * off} ${my + (dx / len) * off} ${b.x} ${b.y}`
  }

  /** Topmost non-line element whose box contains pt (for connector anchoring).
   *  `pad` forgives near-misses just outside the border. */
  private elementAt(pt: { x: number; y: number }, pad = 0): string | null {
    const els = this.store.slide.elements
    for (let i = els.length - 1; i >= 0; i--) {
      const e = els[i]
      if (e.type === 'shape' && (e.shape === 'line' || e.shape === 'path')) continue
      if (boxContains(e, pt, pad)) return e.id
    }
    return null
  }

  private createDrawn(
    kind: DrawKind,
    a: { x: number; y: number },
    b: { x: number; y: number },
    fromA?: { el: string; side: 'auto' | 'top' | 'right' | 'bottom' | 'left' },
    toA?: { el: string; side: 'auto' | 'top' | 'right' | 'bottom' | 'left' },
  ) {
    const ink = readableInk(this.store.slide.background)
    if (kind === 'path' || kind === 'curve-connector') {
      const el = defaultShape('path', { fill: 'transparent', stroke: ink, strokeWidth: 3 }) as ShapeElement
      const mx = (a.x + b.x) / 2
      const my = (a.y + b.y) / 2
      const dx = b.x - a.x
      const dy = b.y - a.y
      const len = Math.hypot(dx, dy) || 1
      // a gentle default bow: the connector bends ~15%, a plain curve 20%
      const off = len * (kind === 'curve-connector' ? 0.15 : 0.2)
      setPathAnchors(el, [a, { x: mx - (dy / len) * off, y: my + (dx / len) * off }, b])
      if (kind === 'curve-connector') {
        // #302: a curve that sticks like a Connector and carries a tip
        el.lineEnd = 'arrow'
        if (fromA) el.from = { el: fromA.el, side: fromA.side }
        if (toA) el.to = { el: toA.el, side: toA.side }
      }
      this.insert(el)
      return
    }
    const el = defaultShape('line', { h: 4, strokeWidth: 3, fill: ink }) as ShapeElement
    setLineEndpoints(el, a, b)
    if (kind === 'connector') {
      el.lineEnd = 'arrow'
      if (fromA) el.from = { el: fromA.el, side: fromA.side }
      if (toA) el.to = { el: toA.el, side: toA.side }
    }
    this.insert(el)
  }

  /** Insert an element, select it, and (for text) drop straight into editing. */
  insert(el: SlideElement, startEditing = false) {
    // inserting while previewing a non-default hover set joins that set —
    // "I'm editing the italy panel" means new content belongs to it
    const slide = this.store.slide
    const preview = this.store.hoverPreview
    if (preview && slide.hover?.type === 'reveal' && preview !== slide.hover.default) {
      el.showOnHover = preview
    }
    this.store.commit(() => {
      // Embedded binary belongs in doc.assets, never inline on the element —
      // that is what makes it reachable by the live-collab blob offload. Done
      // INSIDE the commit so the asset and the element land as one undo step
      // and one sync batch.
      if ((el.type === 'image' || el.type === 'media') && typeof el.src === 'string') {
        el.src = internAsset(this.store.doc, el.src)
      }
      this.store.slide.elements.push(el)
    })
    this.store.select([el.id])
    if (startEditing && el.type === 'text') {
      const node = this.surface?.querySelector<HTMLElement>(`[data-el-id="${CSS.escape(el.id)}"]`)
      if (node) this.startTextEdit(node)
    }
  }
}
