// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// bento/home in your browser: the consent a document's first whoami asks for
// (an identity-port build only: idport.ts). Security ruling ID3, A10.
//
// The question is drawn by THIS page, outside the document's frame, so the
// document can neither draw the answer nor click it:
//   - fullscreen is left first, and the dialog goes live only once
//     document.fullscreenElement is null (a fullscreen frame would hide it);
//   - the frame is made `inert` and covered by an opaque layer while it is up;
//   - the buttons ignore activation until the dialog has been QUIET for
//     ACTIVATE_DELAY_MS: the wait starts when it is shown, and starts again on
//     any press or key during the wait (a stream of clicks or a burst of typing
//     never straddles it; security Q6 F2), on any focus or visibility change of
//     this page, and on any fullscreen change (a double click, or a click aimed
//     at something the document showed a moment before, lands on nothing);
//   - fullscreen entered while the dialog is up (the frame may still hold the
//     activation of the click that asked) is left again at once, so the
//     document can never hide the live dialog and uncover it just before a
//     click it asked for (Q6 F1);
//   - nothing affirmative has focus when it opens (the dialog itself has), and
//     Tab cycles the dialog's own controls only (nothing behind the layer);
//   - a keyboard activation counts only for a key pressed after the dialog went
//     live, never a key held from typing in the document or one that dismissed
//     its alert();
//   - a click counts only when its press started after the dialog went live;
//   - the file is named by the name this page shows for it, never the
//     document's own title, on a line of its own (whoever sent the file chose
//     its name: it is never read as part of the question), and the light
//     tier's caveat is in the dialog, in view. What need not be read to answer
//     stands behind "More about this"; opening it moves the buttons, so it
//     starts the wait again.
// One dialog at a time, per open (idport.ts asks at most once per open).
//
// Text only (textContent): the library requires Trusted Types and allows none.
// For the rigs, the root element carries data-bento-consent: 'waiting' (drawn,
// not yet live), 'live', or absent; data-bento-consent-shown counts dialogs.

/** How long a freshly shown (or refocused) dialog ignores activation. */
export const ACTIVATE_DELAY_MS = 750
/** How long leaving fullscreen may take before the question is answered "no". */
const FULLSCREEN_EXIT_MS = 2000

const root = document.documentElement
let shown = 0

/** Leave fullscreen and wait until nothing is fullscreen; false if it is still fullscreen after the wait. */
async function leaveFullscreen(): Promise<boolean> {
  if (!document.fullscreenElement) return true
  try { await document.exitFullscreen() } catch { /* checked below */ }
  const t0 = performance.now()
  while (document.fullscreenElement && performance.now() - t0 < FULLSCREEN_EXIT_MS) await new Promise((r) => setTimeout(r, 25))
  return document.fullscreenElement === null
}

export interface ConsentAsk {
  /** the file's name as this page shows it (shownName) */
  name: string
  /** the address the document would be told */
  address: string
  /** the open's frame: inert while the dialog is up */
  frame: HTMLIFrameElement
}

/**
 * Ask whether this open may use the person's bento/id. Answers true only for a
 * real, deliberate "Use here"; false for "Not here", Escape, a dialog that
 * could not be drawn (still fullscreen), or `cancel()` (the open closed).
 */
export function askConsent(o: ConsentAsk): { answer: Promise<boolean>; cancel(): void } {
  let done: (v: boolean) => void = () => {}
  const answer = new Promise<boolean>((r) => { done = r })
  let over = false
  let teardown = () => {}
  const finish = (v: boolean) => { if (over) return; over = true; teardown(); done(v) }

  void (async () => {
    if (!(await leaveFullscreen()) || over) return finish(false)

    const el = <K extends keyof HTMLElementTagNameMap>(tag: K, text?: string, cls?: string) => {
      const e = document.createElement(tag)
      if (text !== undefined) e.textContent = text
      if (cls) e.className = cls
      return e
    }
    const layer = el('div', undefined, 'idc-layer')
    layer.id = 'id-consent'
    const card = el('div', undefined, 'idc-card')
    card.setAttribute('role', 'dialog')
    card.setAttribute('aria-modal', 'true')
    card.setAttribute('aria-labelledby', 'idc-title')
    card.tabIndex = -1
    const title = el('h2', 'Use your bento/id in this document?')
    title.id = 'idc-title'
    const asks = el('p', 'The document in this file asks who you are:')
    // the file's name alone, set apart: never quoted into a sentence
    const file = el('p', o.name, 'idc-file')
    file.id = 'idc-file'
    // what the proof it is given carries (identity.ts publicIdentity): the address and the roster chain from setup
    const learns = el('p', `It, and everyone in its live session, will see your address (${o.address}) and when your account and its passkeys were set up or changed.`)
    learns.id = 'idc-learns'
    // the one power that is given: never behind "More about this"
    const may = el('p', 'Until you close it, it can sign its own changes as you do here.')
    may.id = 'idc-may'
    const caveat = el('p', 'This browser keeps your key, not a device’s secure hardware.', 'idc-caveat')
    caveat.id = 'idc-caveat'
    const more = el('details', undefined, 'idc-caveat')
    more.id = 'idc-more'
    const moreName = el('summary', 'More about this')
    more.append(moreName, el('p', 'Others see your ✓ marked as a passkey sign-in: that is bento/id’s light tier.'))
    const row = el('div', undefined, 'idc-row')
    const no = el('button', 'Not here')
    no.id = 'idc-no'
    no.type = 'button'
    const yes = el('button', 'Use here')
    yes.id = 'idc-yes'
    yes.type = 'button'
    row.append(no, yes)
    card.append(title, asks, file, learns, may, caveat, row, more)
    layer.append(card)

    let liveAt = Infinity
    let downAt = -Infinity
    let keyArmed: string | null = null
    const arm = () => {
      liveAt = performance.now() + ACTIVATE_DELAY_MS
      keyArmed = null
      root.setAttribute('data-bento-consent', 'waiting')
      setTimeout(() => { if (!over && performance.now() >= liveAt && !document.fullscreenElement) root.setAttribute('data-bento-consent', 'live') }, ACTIVATE_DELAY_MS + 5)
    }
    const onKey = (e: KeyboardEvent) => {
      // a key during the wait starts it again; a key counts only when it was pressed (not repeated) after the dialog went live
      const early = performance.now() < liveAt
      if (early) arm()
      keyArmed = !e.repeat && !early ? e.key : null
      if (e.key === 'Tab') {
        // focus stays in the dialog: Tab and Shift+Tab cycle its two buttons and "More about this"
        e.preventDefault()
        const order: HTMLElement[] = [no, yes, moreName], n = order.length
        const i = order.indexOf(document.activeElement as HTMLElement)
        order[i < 0 ? (e.shiftKey ? n - 1 : 0) : (i + (e.shiftKey ? n - 1 : 1)) % n].focus()
      }
      if (e.key === 'Escape' && keyArmed === 'Escape') finish(false)
    }
    // a press during the wait starts it again
    const onDown = () => { if (performance.now() < liveAt) arm(); downAt = performance.now() }
    // The focus belongs to the dialog while it is up. An inert frame can still take it from its own
    // script (measured: Chromium, a cross-origin frame), and then the person's keys reach the document:
    // when this page loses focus, or fullscreen changes, the dialog takes it back.
    const reclaim = () => setTimeout(() => { if (!over && !layer.contains(document.activeElement)) card.focus() }, 0)
    const onChange = () => { arm(); reclaim() }
    // fullscreen while the dialog is up: leave it again, and wait again (also when it ends)
    const onFs = () => { if (document.fullscreenElement) void document.exitFullscreen().catch(() => {}); arm(); reclaim() }
    const act = (v: boolean) => (e: MouseEvent) => {
      // never while anything is fullscreen: the browser may refuse or delay the exit onFs asks for, and then the
      // fullscreen element covers the dialog while the keyboard can still reach its buttons
      if (!e.isTrusted || document.fullscreenElement) return
      // the delay is enforced at the START of the gesture: a press (or key) before
      // the dialog went live never counts, wherever it is released
      if (e.detail === 0) {
        // the keyboard: Enter or Space, pressed after the dialog went live, used once
        if (keyArmed !== 'Enter' && keyArmed !== ' ') return
        keyArmed = null
      } else if (downAt < liveAt) return
      finish(v)
    }
    more.addEventListener('toggle', arm)
    no.addEventListener('click', act(false))
    yes.addEventListener('click', act(true))
    layer.addEventListener('pointerdown', onDown, true)
    addEventListener('keydown', onKey, true)
    // the page's own focus (not an element's: those events do not bubble to a non-capturing window listener)
    addEventListener('focus', onChange)
    addEventListener('blur', onChange)
    document.addEventListener('visibilitychange', onChange)
    document.addEventListener('fullscreenchange', onFs)

    teardown = () => {
      removeEventListener('keydown', onKey, true)
      removeEventListener('focus', onChange)
      removeEventListener('blur', onChange)
      document.removeEventListener('visibilitychange', onChange)
      document.removeEventListener('fullscreenchange', onFs)
      layer.remove()
      o.frame.inert = false
      root.removeAttribute('data-bento-consent')
    }

    o.frame.inert = true
    document.body.appendChild(layer)
    root.setAttribute('data-bento-consent-shown', String(++shown))
    // no affirmative default: the dialog itself takes focus
    card.focus()
    arm()
  })()

  return { answer, cancel: () => finish(false) }
}
