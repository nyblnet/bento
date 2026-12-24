// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The workshop tools' chrome: the dot vote, the facilitator's timer and
// "Cluster by colour". The logic is workshop.ts (pure, rig-tested); this is
// the part a person touches.
//
// HOW IT SITS ON THE CANVAS WITHOUT OWNING IT. Voting is a canvas tool
// (`{ t: 'vote' }`) only so the canvas draws no handles and offers no connect
// dots while it is on, and so every drag pans and a pinch zooms. A CLICK on a
// shape (pressed and released in place, one pointer) is the vote: watched
// here, in the CAPTURE phase on the canvas root, while the press goes on to
// the canvas as a pan that never moved.
// Choosing any other tool, or Escape, leaves the vote.
//
// WHAT IS NOT IN THE FILE: how many dots a vote gives, whether a vote is open,
// the timer. They are this reader's, kept per tab, until a shared session
// exists to hold them (docs/DECISIONS.md, 2026-12-21). The votes themselves
// are in the file, on the items.
//
// Every string from the drawing reaches the chrome through textContent.

import './workshop.css'
import type { Store } from './store.ts'
import type { Canvas, Tool } from './canvas.ts'
import type { Menu } from '../../kernel/src/ui/menu.ts'
import { createDialog } from '../../kernel/src/ui/dialog.ts'
import { t } from './i18n.ts'
import { msg } from './msg.ts'
import type { Command } from './commands.ts'
import { isShape, unionBox, shapeBounds, type Shape } from './model.ts'
import { kindOf } from './kinds.ts'
import {
  DEFAULT_DOTS, MAX_DOTS, TimerModel, applyClusters, castVote, clearVotes, clusterable, colourName, dotsUsed,
  formatClock, hasVotes, obstaclesFor, parseDuration, planClusters, retractVote, tally, voterId, voteTotal, type Ranked,
} from './workshop.ts'

export interface WorkshopEnv {
  store: Store
  canvas: Canvas
  stage: HTMLElement
  toast: (msg: string) => void
  /** run now, and again when the reader picks another language */
  say: (fn: () => void) => void
}

export interface Workshop {
  /** rows for the More menu */
  fillMenu(menu: Menu): void
  /** the canvas tool changed */
  onTool(tool: Tool): void
  /** the scripting surface (window.bento.workshop) */
  api: Record<string, unknown>
  /** (integration) Shift+D and Shift+T as commands for draw's one list, so the
   *  ? sheet and the palette have them (commands.ts) */
  commands: Command[]
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (text) n.textContent = text
  return n
}

function btn(cls: string, text: string, onClick: () => void): HTMLButtonElement {
  const b = el('button', `d-btn ${cls}`.trim(), text)
  b.type = 'button'
  b.addEventListener('click', onClick)
  return b
}

const named = (b: HTMLElement, name: string): void => { b.title = name; b.setAttribute('aria-label', name) }

const ls = {
  get(key: string): string | null { try { return localStorage.getItem(key) } catch { return null } },
  set(key: string, v: string): void { try { localStorage.setItem(key, v) } catch { /* private window */ } },
}

const DOTS_KEY = 'bento-draw:vote-dots'
const CHIME_KEY = 'bento-draw:timer-chime'
const FRAMES_KEY = 'bento-draw:cluster-frames'
/** How far, in screen pixels, a press may travel and still be a click. */
const CLICK_SLOP = 6

/** What a shape is called in a list: its words, else its kind. */
const nameOf = (s: Shape): string => {
  const words = (s.text ?? '').trim().replace(/\s+/g, ' ')
  return words ? (words.length > 80 ? `${words.slice(0, 79)}…` : words) : `${t('(no text)')}, ${t(kindOf(s.kind).name)}`
}

export function mountWorkshop(env: WorkshopEnv): Workshop {
  const { store, canvas, stage, toast, say } = env
  const root = canvas.root

  // ── the dock: the vote bar and the timer, bottom right of the stage
  const dock = el('div', 'd-ws')
  const live = el('div', 'd-sr')
  live.setAttribute('aria-live', 'polite')
  const alarm = el('div', 'd-sr')
  alarm.setAttribute('aria-live', 'assertive')
  stage.append(dock, live, alarm)
  const tell = (msg: string): void => { live.textContent = ''; requestAnimationFrame(() => { live.textContent = msg }) }

  // ───────────────────────────────────────────────────────────── voting

  let voting = false
  let dots = Math.min(MAX_DOTS, Math.max(1, Number(ls.get(DOTS_KEY)) || DEFAULT_DOTS))
  const me = voterId()

  const voteBar = el('div', 'd-ws-bar d-ws-vote')
  voteBar.setAttribute('role', 'group')
  voteBar.hidden = true
  const voteTitle = el('strong', 'd-ws-title')
  const pips = el('span', 'd-ws-pips')
  pips.setAttribute('aria-hidden', 'true')
  const left = el('span', 'd-ws-left')
  left.setAttribute('role', 'status')
  const hint = el('span', 'd-ws-hint')
  const endBtn = btn('d-primary', '', () => endVote(true))
  voteBar.append(voteTitle, pips, left, endBtn, hint)
  dock.append(voteBar)

  const paintVote = (): void => {
    voteBar.hidden = !voting
    root.classList.toggle('d-voting', voting)
    // named whether shown or not: a hidden control still has a name
    voteTitle.textContent = t('Dot vote')
    voteBar.setAttribute('aria-label', t('Dot vote'))
    endBtn.textContent = t('End vote')
    if (!voting) return
    const used = Math.min(dotsUsed(store.page, me), dots)
    left.textContent = t('Dots left: {left} of {n}', { left: String(dots - used), n: String(dots) })
    hint.textContent = t('Click a shape to add a dot. Shift-click takes one back.')
    pips.replaceChildren()
    for (let i = 0; i < dots; i++) pips.append(el('span', i < dots - used ? 'd-ws-pip' : 'd-ws-pip used'))
  }

  function vote(id: string): boolean {
    if (store.readOnly) return false
    const it = store.page.shapes.find((s) => s.id === id)
    if (!it || !isShape(it)) return false
    let res = ''
    // the check runs on the page as it is; only a cast edits it
    if (dotsUsed(store.page, me) >= dots) res = 'none-left'
    else store.change(() => { res = castVote(store.page, id, me, dots) })
    if (res === 'none-left') {
      const msg = t('All your dots are placed ({n}). Shift-click a shape to take one back.', { n: String(dots) })
      toast(msg)
      tell(msg)
      return false
    }
    if (res !== 'ok') return false
    const left = dots - dotsUsed(store.page, me)
    tell(t('Dot added to {name}. {left} left.', { name: nameOf(it), left: String(left) }))
    return true
  }

  function unvote(id: string): boolean {
    if (store.readOnly) return false
    const it = store.page.shapes.find((s) => s.id === id)
    if (!it || !isShape(it)) return false
    let done = false
    store.change(() => { done = retractVote(store.page, id, me) })
    if (!done) { tell(t('You have no dot on {name}.', { name: nameOf(it) })); return false }
    tell(t('Dot taken back from {name}. {left} left.', { name: nameOf(it), left: String(dots - dotsUsed(store.page, me)) }))
    return true
  }

  function startVote(n = dots, clearFirst = false): boolean {
    if (store.readOnly) return false
    dots = Math.min(MAX_DOTS, Math.max(1, Math.floor(n) || DEFAULT_DOTS))
    ls.set(DOTS_KEY, String(dots))
    if (clearFirst) store.change(() => { clearVotes(store.page) })
    voting = true
    canvas.setTool({ t: 'vote' })
    root.focus({ preventScroll: true })
    paintVote()
    tell(t('Dot vote started, with {n} dot(s) each. Click a shape, or select it and press Enter, to add a dot.', { n: String(dots) }))
    return true
  }

  /** Leave the vote; `results` shows what it came to. */
  function endVote(results: boolean): void {
    const was = voting
    voting = false
    if (canvas.tool.t === 'vote') canvas.setTool({ t: 'select' })
    paintVote()
    if (was && results) resultsDialog()
  }

  function onTool(tool: Tool): void {
    if (tool.t === 'vote' || !voting) return
    // another tool was chosen: the vote is left, and can be started again
    voting = false
    paintVote()
    toast(t('Voting paused. Start the dot vote again to go on; your dots are kept.'))
  }

  // a click on a shape while voting is a vote, and nothing else
  const shapeAt = (e: MouseEvent): Shape | null => {
    const it = canvas.hit(canvas.toPage(e.clientX, e.clientY), { shapesOnly: true })
    return it && isShape(it) ? it : null
  }
  // A dot is a CLICK: pressed and let go on one shape without travelling.
  // The press itself goes on to the canvas, whose vote tool pans, so a drag
  // over a board full of notes moves the view and a pinch zooms it: neither
  // is a vote. A second finger calls the press off.
  let press: { id: string; pid: number; x: number; y: number; back: boolean } | null = null
  const down = new Set<number>()
  root.addEventListener('pointerdown', (e) => {
    down.add(e.pointerId)
    if (down.size > 1) { press = null; return }
    if (!voting || canvas.tool.t !== 'vote' || e.button !== 0) return
    const s = shapeAt(e)
    // not selected: a vote is not an edit, and the selection's bar would
    // cover the board being voted on
    press = s ? { id: s.id, pid: e.pointerId, x: e.clientX, y: e.clientY, back: e.shiftKey || e.altKey } : null
  }, true)
  root.addEventListener('pointermove', (e) => {
    if (press?.pid === e.pointerId && Math.hypot(e.clientX - press.x, e.clientY - press.y) > CLICK_SLOP) press = null
  }, true)
  // a pointer let go anywhere is no longer down (seen first, on the window)
  for (const type of ['pointerup', 'pointercancel'] as const) window.addEventListener(type, (e) => { down.delete(e.pointerId) }, true)
  const release = (e: PointerEvent): void => {
    const p = press
    if (!p || p.pid !== e.pointerId) return
    press = null
    if (e.type !== 'pointerup' || !voting || canvas.tool.t !== 'vote') return
    if (Math.hypot(e.clientX - p.x, e.clientY - p.y) > CLICK_SLOP) return
    // still the same shape under the pointer (the view did not move it away)
    if (shapeAt(e)?.id !== p.id) return
    root.focus({ preventScroll: true })
    if (p.back) unvote(p.id)
    else vote(p.id)
  }
  root.addEventListener('pointerup', release, true)
  root.addEventListener('pointercancel', release, true)
  root.addEventListener('dblclick', (e) => { if (voting && shapeAt(e)) e.stopImmediatePropagation() }, true)

  const typing = (): boolean => {
    const a = document.activeElement
    return !!a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.tagName === 'SELECT' || (a as HTMLElement).isContentEditable)
  }
  root.addEventListener('keydown', (e) => {
    if (typing() || e.metaKey || e.ctrlKey || e.altKey) return
    const stop = (): void => { e.preventDefault(); e.stopImmediatePropagation() }
    // Shift+D, the dot vote, and Shift+T, the timer (docs/DECISIONS.md,
    // 2026-12-21), are `commands` below, dispatched by draw's command list
    if (!voting || canvas.tool.t !== 'vote') return
    const one = store.selection.size === 1 ? [...store.selection][0] : null
    if (e.key === 'Escape') { stop(); endVote(true); return }
    if (!one) return
    if (e.key === 'Enter' || e.key === '+' || e.key === '=') { stop(); vote(one); return }
    if (e.key === '-' || e.key === 'Delete' || e.key === 'Backspace') { stop(); unvote(one) }
  }, true)

  store.on('doc', () => { if (voting) paintVote() })
  store.on('view', () => { if (voting) paintVote() })

  function voteDialog(): void {
    const body = el('div', 'd-form')
    const field = el('label', 'd-ws-field')
    const input = el('input')
    input.type = 'number'
    input.min = '1'
    input.max = String(MAX_DOTS)
    input.step = '1'
    input.value = String(dots)
    field.append(el('span', '', t('Dots per person')), input)
    body.append(el('p', 'd-hint', t('Everyone gets the same number of dots for this page. Click a shape to add one of yours; Shift-click takes it back. Votes are saved in the drawing.')), field)
    const already = hasVotes(store.page)
    const clear = el('input')
    clear.type = 'checkbox'
    if (already) {
      const row = el('label', 'd-ws-check')
      row.append(clear, el('span', '', t('Clear the dots already on this page ({n})', { n: String(tally(store.page).reduce((a, r) => a + r.total, 0)) })))
      body.append(row)
    }
    const err = el('p', 'd-err')
    err.setAttribute('role', 'alert')
    body.append(err)
    const go = btn('d-primary', t('Start voting'), () => {
      const v = Number(input.value)
      if (!Number.isInteger(v) || v < 1 || v > MAX_DOTS) { err.textContent = t('Choose from 1 to {max} dots.', { max: String(MAX_DOTS) }); input.focus(); return }
      started = true
      dlg.close()
      startVote(v, already && clear.checked)
    })
    const cancel = btn('', t('Cancel'), () => dlg.close())
    let started = false
    const dlg = createDialog({
      title: t('Start a dot vote'), content: body, actions: [cancel, go],
      onClose: () => { if (!started) root.focus({ preventScroll: true }) },
    })
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); go.click() } })
    dlg.open()
    input.focus()
    input.select()
  }

  function resultsDialog(): void {
    const rows: Ranked[] = tally(store.page, me)
    const body = el('div', 'd-form d-ws-results')
    const total = rows.reduce((a, r) => a + r.total, 0)
    let reveal: string | null = null
    if (!rows.length) body.append(el('p', 'd-hint', t('No dots were placed on this page.')))
    else {
      body.append(el('p', 'd-hint', t('Dots placed: {n}, on items: {k}. Choose one to show it on the page.', { n: String(total), k: String(rows.length) })))
      const list = el('ol', 'd-ws-rank')
      const byId = new Map(store.page.shapes.map((s) => [s.id, s]))
      for (const r of rows) {
        const s = byId.get(r.id)
        if (!s || !isShape(s)) continue
        const li = el('li')
        const b = el('button', 'd-row d-ws-row')
        b.type = 'button'
        const rank = el('span', 'd-ws-rankno', String(r.rank))
        const words = el('span', 'd-ws-words', nameOf(s))
        words.dir = 'auto'
        const count = el('span', 'd-ws-count', t('Dots: {n}', { n: String(r.total) }))
        b.append(rank, words, count)
        if (r.mine) b.append(el('small', '', t('Yours: {n}', { n: String(r.mine) })))
        b.addEventListener('click', () => { reveal = r.id; dlg.close() })
        li.append(b)
        list.append(li)
      }
      body.append(list)
    }
    const clear = btn('', t('Clear votes'), () => {
      dlg.close()
      clearAll()
    })
    clear.disabled = !rows.length || store.readOnly
    const done = btn('d-primary', t('Done'), () => dlg.close())
    const dlg = createDialog({
      title: t('Vote results'), content: body, actions: [clear, done],
      onClose: () => {
        root.focus({ preventScroll: true })
        if (reveal) { store.select([reveal]); canvas.reveal(reveal) }
      },
    })
    dlg.open()
  }

  function clearAll(): boolean {
    if (store.readOnly) return false
    const changed = store.change(() => { clearVotes(store.page) })
    if (changed) toast(t('Votes cleared. Undo brings them back.'))
    if (voting) paintVote()
    return changed
  }

  say(paintVote)

  // ────────────────────────────────────────────────────────────── timer

  const timer = new TimerModel()
  let chime = ls.get(CHIME_KEY) !== 'off'
  let chimes = 0
  let audio: AudioContext | null = null
  let ticker: ReturnType<typeof setInterval> | undefined
  let warned = false

  const pill = el('div', 'd-ws-bar d-ws-timer')
  pill.setAttribute('role', 'group')
  pill.hidden = true
  const clock = el('span', 'd-ws-clock')
  clock.setAttribute('role', 'timer')
  const clockNote = el('span', 'd-ws-up')
  const bPause = btn('d-ws-mini', '', () => { if (timer.state === 'running') timer.pause(Date.now()); else timer.resume(Date.now()); paintTimer() })
  const bAdd = btn('d-ws-mini', '', () => { timer.add(60_000, Date.now()); warned = timer.remaining(Date.now()) <= 60_000; run(); paintTimer() })
  const bStop = btn('d-ws-mini', '×', () => { stopTimer(); root.focus({ preventScroll: true }) })
  pill.append(clock, clockNote, bPause, bAdd, bStop)
  dock.append(pill)

  function paintTimer(): void {
    const now = Date.now()
    pill.hidden = timer.state === 'idle'
    pill.classList.toggle('done', timer.state === 'done')
    pill.classList.toggle('paused', timer.state === 'paused')
    pill.setAttribute('aria-label', t('Timer'))
    clock.textContent = formatClock(timer.remaining(now))
    clockNote.textContent = timer.state === 'done' ? t('Time is up') : timer.state === 'paused' ? t('Paused') : ''
    bPause.hidden = timer.state === 'done'
    bPause.textContent = timer.state === 'paused' ? '▶' : '❚❚'
    named(bPause, timer.state === 'paused' ? t('Resume the timer') : t('Pause the timer'))
    bAdd.textContent = t('+1 min')
    named(bAdd, t('Add a minute'))
    named(bStop, timer.state === 'done' ? t('Dismiss the timer') : t('Stop the timer'))
  }

  function tick(): void {
    const now = Date.now()
    if (timer.tick(now)) {
      clearInterval(ticker)
      ticker = undefined
      paintTimer()
      alarm.textContent = ''
      requestAnimationFrame(() => { alarm.textContent = t('Time is up') })
      if (chime) playChime()
      return
    }
    if (timer.state === 'running' && !warned && timer.total > 120_000 && timer.remaining(now) <= 60_000) {
      warned = true
      tell(t('One minute left'))
    }
    paintTimer()
  }

  function run(): void {
    if (ticker === undefined) ticker = setInterval(tick, 250)
  }

  function startTimer(ms: number): boolean {
    if (!Number.isFinite(ms) || ms < 1000) return false
    primeAudio()
    timer.start(ms, Date.now())
    warned = false
    run()
    paintTimer()
    tell(t('Timer started: {time}', { time: formatClock(timer.remaining(Date.now())) }))
    return true
  }

  function stopTimer(): void {
    timer.stop()
    clearInterval(ticker)
    ticker = undefined
    paintTimer()
  }

  /** The audio context is made while the person is clicking Start: a browser
   *  lets a page make sound only after a gesture. Nothing is fetched: the
   *  chime is three sine tones. */
  function primeAudio(): void {
    if (!chime || audio) return
    try {
      const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      if (AC) audio = new AC()
      void audio?.resume().catch(() => {})
    } catch { audio = null }
  }

  function playChime(): void {
    chimes++
    const ctx = audio
    if (!ctx) return
    try {
      void ctx.resume().catch(() => {})
      const t0 = ctx.currentTime + 0.02
      ;[659.25, 880, 1318.51].forEach((f, i) => {
        const o = ctx.createOscillator()
        const g = ctx.createGain()
        o.type = 'sine'
        o.frequency.value = f
        const at = t0 + i * 0.2
        g.gain.setValueAtTime(0.0001, at)
        g.gain.exponentialRampToValueAtTime(0.16, at + 0.02)
        g.gain.exponentialRampToValueAtTime(0.0001, at + 1.2)
        o.connect(g).connect(ctx.destination)
        o.start(at)
        o.stop(at + 1.25)
      })
    } catch { /* no sound is not an error: the pill and the announcement remain */ }
  }

  function timerDialog(): void {
    const body = el('div', 'd-form')
    const presets = el('div', 'd-ws-presets')
    presets.setAttribute('role', 'group')
    presets.setAttribute('aria-label', t('Presets'))
    let started = false
    const begin = (ms: number): void => { started = true; dlg.close(); startTimer(ms); root.focus({ preventScroll: true }) }
    for (const m of [1, 3, 5, 10]) presets.append(btn('d-ws-preset', t('{n} min', { n: String(m) }), () => begin(m * 60_000)))
    const field = el('label', 'd-ws-field')
    const input = el('input')
    input.type = 'text'
    input.inputMode = 'decimal'
    input.placeholder = '7:30'
    input.autocomplete = 'off'
    field.append(el('span', '', t('Custom (minutes, or m:ss)')), input)
    const sound = el('label', 'd-ws-check')
    const box = el('input')
    box.type = 'checkbox'
    box.checked = chime
    box.addEventListener('change', () => { chime = box.checked; ls.set(CHIME_KEY, chime ? 'on' : 'off') })
    sound.append(box, el('span', '', t('Chime at the end')))
    const err = el('p', 'd-err')
    err.setAttribute('role', 'alert')
    body.append(el('p', 'd-hint', t('A timer for this screen only: it is not saved in the drawing.')), presets, field, sound, err)
    const go = btn('d-primary', t('Start'), () => {
      const ms = parseDuration(input.value)
      if (ms === null) { err.textContent = t('Type minutes, like 5 or 2:30, up to 3 hours.'); input.focus(); return }
      begin(ms)
    })
    const cancel = btn('', t('Cancel'), () => dlg.close())
    const dlg = createDialog({
      title: t('Timer'), content: body, actions: [cancel, go],
      onClose: () => { if (!started) root.focus({ preventScroll: true }) },
    })
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); go.click() } })
    dlg.open()
  }

  say(paintTimer)

  // ──────────────────────────────────────────────────────────── cluster

  function cluster(frames: boolean): { moved: number; groups: number; frames: string[] } | null {
    if (store.readOnly) return null
    const notes = clusterable(store.page, store.selection)
    const plan = planClusters(notes, frames, obstaclesFor(store.page, notes))
    if (!plan) {
      toast(t('Nothing to cluster: select two or more sticky notes, or add some to the page.'))
      return null
    }
    let made: string[] = []
    store.change(() => {
      made = applyClusters(store.page, plan, frames ? (fill) => { const n = colourName(fill); return n ? t(n) : fill.toUpperCase() } : undefined)
    })
    const ids = [...plan.moves.keys(), ...made]
    store.select(ids)
    const box = unionBox(store.page.shapes.filter((s): s is Shape => isShape(s) && ids.includes(s.id)).map(shapeBounds))
    const v = canvas.viewBox()
    if (box && !(box.x >= v.x && box.y >= v.y && box.x + box.w <= v.x + v.w && box.y + box.h <= v.y + v.h)) canvas.fit(box, canvas.cam.z)
    const msg = t('{n} sticky note(s) grouped into {k} colour group(s).', { n: String(plan.moves.size), k: String(plan.groups.length) })
    toast(msg)
    tell(msg)
    return { moved: plan.moves.size, groups: plan.groups.length, frames: made }
  }

  function clusterDialog(): void {
    const notes = clusterable(store.page, store.selection)
    if (notes.length < 2) { cluster(false); root.focus({ preventScroll: true }); return }
    const plan = planClusters(notes, false)!
    const body = el('div', 'd-form')
    const sel = notes.length < store.page.shapes.filter((s) => s.kind === 'sticky' && !s.locked).length
    body.append(el('p', 'd-hint', (sel
      ? t('The {n} selected sticky notes will be grouped by colour: {k} group(s), side by side.', { n: String(notes.length), k: String(plan.groups.length) })
      : t('All {n} sticky notes on this page will be grouped by colour: {k} group(s), side by side.', { n: String(notes.length), k: String(plan.groups.length) }))))
    const row = el('label', 'd-ws-check')
    const box = el('input')
    box.type = 'checkbox'
    box.checked = ls.get(FRAMES_KEY) !== 'off'
    row.append(box, el('span', '', t('Put each colour in a frame named after it')))
    body.append(row)
    const go = btn('d-primary', t('Cluster'), () => {
      ls.set(FRAMES_KEY, box.checked ? 'on' : 'off')
      dlg.close()
      cluster(box.checked)
    })
    const cancel = btn('', t('Cancel'), () => dlg.close())
    const dlg = createDialog({
      title: t('Cluster by colour'), content: body, actions: [cancel, go],
      onClose: () => root.focus({ preventScroll: true }),
    })
    dlg.open()
    go.focus()
  }

  // ─────────────────────────────────────────────────────────────── menu

  function fillMenu(menu: Menu): void {
    const ro = store.readOnly
    if (voting) menu.item(t('End the dot vote (Shift+D)'), () => endVote(true))
    else menu.item(t('Start a dot vote… (Shift+D)'), voteDialog, { off: ro })
    if (hasVotes(store.page)) {
      menu.item(t('Vote results…'), resultsDialog)
      menu.item(t('Clear votes on this page'), () => { clearAll(); root.focus({ preventScroll: true }) }, { off: ro })
      menu.item(canvas.exportVotes ? t('Votes in SVG exports: shown') : t('Votes in SVG exports: left out'), () => { canvas.exportVotes = !canvas.exportVotes })
    }
    menu.item(t('Timer… (Shift+T)'), timerDialog)
    menu.item(t('Cluster sticky notes by colour…'), clusterDialog, { off: ro })
  }

  const commands: Command[] = [
    {
      id: 'dot-vote', group: 'edit', en: msg('Dot vote'), title: () => (voting ? t('End the dot vote') : t('Start a dot vote')), keys: ['Shift+D'],
      run: () => { if (voting) endVote(true); else if (!store.readOnly) voteDialog() },
    },
    { id: 'timer', group: 'view', en: msg('Timer'), title: () => t('Timer'), keys: ['Shift+T'], run: () => timerDialog() },
  ]

  return {
    commands,
    fillMenu,
    onTool,
    api: {
      get voter() { return me },
      get voting() { return voting },
      get dots() { return dots },
      startVote: (n?: number, clearFirst = false) => startVote(n, clearFirst),
      endVote: (results = false) => endVote(results),
      vote, unvote,
      tally: () => tally(store.page, me),
      total: (id: string) => voteTotal(store.page.shapes.find((s) => s.id === id)),
      clearVotes: clearAll,
      startTimer, stopTimer,
      pauseTimer: () => { timer.pause(Date.now()); paintTimer() },
      resumeTimer: () => { timer.resume(Date.now()); paintTimer() },
      timer: () => ({ state: timer.state, remaining: timer.remaining(Date.now()), text: formatClock(timer.remaining(Date.now())), chimes, audio: !!audio }),
      cluster: (frames = true) => cluster(frames),
    },
  }
}
