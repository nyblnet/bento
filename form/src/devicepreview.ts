// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The owner's Preview, at the size a respondent holds it: Desktop, Tablet or
// Mobile, light or dark.
//
// Fill mode is not drawn any differently here. It is drawn into a "screen"
// element of the device's width, and that element is a CSS container: the
// narrow rules fill keeps for a small window (views.css, @media) are repeated
// against the container (devicepreview.css, @container), and fill's one
// width-driven redraw (a matrix becoming one group per row) is handed a
// NarrowSource that reads the screen's width instead of the window's. So what
// the owner sees in the 390px frame is what a 390px phone lays out.
//
// The choice is the VIEWER's: kept in this browser's storage, never in the
// document, like the theme and the language.

import { t } from './i18n.ts'
import { lsJson, lsSetJson } from '../../kernel/src/storage.ts'
import { resolvedTheme } from '../../kernel/src/theme.ts'
import type { NarrowSource, Unmount } from './contract.ts'

export type Device = 'desktop' | 'tablet' | 'mobile'
export const DEVICES: readonly Device[] = ['desktop', 'tablet', 'mobile']
/** The screen width each device is previewed at, in CSS pixels. */
export const DEVICE_WIDTH: Record<Device, number | null> = { desktop: null, tablet: 768, mobile: 390 }
/** fill's narrow layout starts below this (views.css, fill.ts NARROW) */
const NARROW_BELOW = 560

export const PREVIEW_PREF_KEY = 'bento-form-preview'
interface Pref { device?: Device; dark?: boolean }

function readPref(): Pref {
  const p = lsJson<Pref>(PREVIEW_PREF_KEY, {})
  return p && typeof p === 'object' ? p : {}
}

function h<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  if (text !== undefined) e.textContent = text
  return e
}

const deviceLabel = (d: Device): string =>
  d === 'desktop' ? t('Desktop') : d === 'tablet' ? t('Tablet') : t('Mobile')

/**
 * Draw the preview bar and a screen, and let `draw` put fill mode in the
 * screen. `draw` is called once; changing the device or the scheme resizes
 * and repaints around the same fill, so answers typed into the preview stay.
 */
export function mountDevicePreview(
  root: HTMLElement,
  draw: (screen: HTMLElement, narrow: NarrowSource) => Unmount,
): Unmount {
  const pref = readPref()
  let device: Device = DEVICES.includes(pref.device as Device) ? (pref.device as Device) : 'desktop'
  let dark = typeof pref.dark === 'boolean' ? pref.dark : resolvedTheme() === 'dark'

  const wrap = h('div', 'fm-dev')
  const bar = h('div', 'fm-dev-bar')
  const group = h('div', 'fm-dev-seg')
  group.setAttribute('role', 'radiogroup')
  group.setAttribute('aria-label', t('Preview size'))
  const radios = {} as Record<Device, HTMLButtonElement>
  for (const d of DEVICES) {
    const b = h('button', 'fm-dev-opt', deviceLabel(d))
    b.type = 'button'
    b.dataset.device = d
    b.setAttribute('role', 'radio')
    b.onclick = () => choose(d, false)
    radios[d] = b
    group.append(b)
  }
  const darkBtn = h('button', 'fm-dev-dark', t('Dark'))
  darkBtn.type = 'button'
  darkBtn.title = t('Show the form as it looks in dark mode')
  darkBtn.onclick = () => {
    dark = !dark
    save()
    paint()
  }
  bar.append(group, darkBtn)

  const stage = h('div', 'fm-dev-stage')
  const bezel = h('div', 'fm-dev-bezel')
  const screen = h('div', 'fm-dev-screen')
  bezel.append(screen)
  stage.append(bezel)
  wrap.append(bar, stage)
  root.replaceChildren(wrap)

  // ── the width fill lays out against
  const watchers = new Set<() => void>()
  let wasNarrow: boolean | null = null
  const isNarrow = (): boolean => {
    // the screen's own width when it is laid out; the device's when it is not
    // (a hidden panel measures 0)
    const w = screen.clientWidth || DEVICE_WIDTH[device] || window.innerWidth
    return w < NARROW_BELOW
  }
  const recheck = (): void => {
    const now = isNarrow()
    if (now === wasNarrow) return
    wasNarrow = now
    for (const fn of [...watchers]) fn()
  }
  const narrow: NarrowSource = {
    matches: () => {
      wasNarrow = isNarrow()
      return wasNarrow
    },
    watch: (fn) => {
      watchers.add(fn)
      return () => { watchers.delete(fn) }
    },
  }
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(recheck) : null
  ro?.observe(screen)
  window.addEventListener('resize', recheck)

  const save = (): void => { lsSetJson(PREVIEW_PREF_KEY, { device, dark }) }

  const paint = (): void => {
    wrap.dataset.device = device
    screen.dataset.scheme = dark ? 'dark' : 'light'
    const w = DEVICE_WIDTH[device]
    if (w) wrap.style.setProperty('--fm-dev-w', `${w}px`)
    else wrap.style.removeProperty('--fm-dev-w')
    for (const d of DEVICES) {
      const on = d === device
      radios[d].setAttribute('aria-checked', String(on))
      radios[d].tabIndex = on ? 0 : -1
      radios[d].classList.toggle('on', on)
    }
    darkBtn.setAttribute('aria-pressed', String(dark))
    // synchronously, so the layout is right even where no resize event comes
    // (a hidden tab renders nothing, and observers wait for a render)
    recheck()
  }

  function choose(d: Device, focus: boolean): void {
    if (d !== device) {
      device = d
      save()
      paint()
    }
    if (focus) radios[d].focus()
  }

  // The radio-group pattern: one tab stop; arrows move AND select.
  group.addEventListener('keydown', (e) => {
    const at = DEVICES.indexOf((e.target as HTMLElement).dataset?.device as Device)
    if (at < 0) return
    const rtl = getComputedStyle(group).direction === 'rtl'
    // null: not a key the group answers. -1 is a real step back from the
    // first option, and wraps to the last like a step on from the last does.
    let to: number | null = null
    if (e.key === 'ArrowRight') to = at + (rtl ? -1 : 1)
    else if (e.key === 'ArrowLeft') to = at + (rtl ? 1 : -1)
    else if (e.key === 'ArrowDown') to = at + 1
    else if (e.key === 'ArrowUp') to = at - 1
    else if (e.key === 'Home') to = 0
    else if (e.key === 'End') to = DEVICES.length - 1
    if (to === null) return
    e.preventDefault()
    choose(DEVICES[(to + DEVICES.length) % DEVICES.length], true)
  })

  paint()
  const inner = draw(screen, narrow)
  return () => {
    inner()
    ro?.disconnect()
    window.removeEventListener('resize', recheck)
    watchers.clear()
  }
}
