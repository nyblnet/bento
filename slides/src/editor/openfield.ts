// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// A field that holds a text of the deck while somebody types in it, and the two things there are to say when that text could not go in
// where it was (openplaces.ts has the rules; wordsbar.ts says it).
import type { Store } from '../store'
import type { GonePlace } from '../../../kernel/src/gonewords.ts'
import { DOC_NODE } from '../../../kernel/src/sync/crdt.ts'
import { caretIn, leftOut, mergeHeld, openAt, typedIn, type HeldWords, type Open } from '../openplaces'

/** Who tells them: the notice of the editor in this page (editor.ts). Nobody while the deck is not shared: then nobody else writes in it. */
export const tell: { gone(l: GonePlace[]): void; held(l: HeldWords): void; parts(node: string, k: string): string[] | undefined } = { gone() {}, held() {}, parts: () => undefined }

/** One text of the deck. `read`: undefined, it is not there any more. */
export interface Held {
  store: Store
  /** whose it is; none: the deck's */
  slide?: string; el?: string
  /** …and under which key, for the notice */
  k: string
  /** …and which of several there */
  part?: string
  read(): string | undefined
  write(v: string): void
}
/** `typed` went into a place that said `opened`: it goes into what that place says now, or they are told. Is there something to write? */
export function settle(h: Held, opened: string, typed: string, was: Open | undefined): string | undefined {
  const now = h.read()
  if (now === undefined) {
    if (typed !== opened && was) tell.gone(leftOut(h.store.doc, was, [{ k: h.k, v: typedIn(opened, typed).join(' ') }], (x) => { if (h.k in x || !x[h.k]) x[h.k] = typed }))
    return undefined
  }
  const v = mergeHeld(opened, typed, now)
  if (v !== null) return v === now ? undefined : v
  tell.held({ node: h.slide ? was?.node ?? h.slide : DOC_NODE, k: h.k, part: `open ${h.part ?? ''}`, mine: typed, theirs: now, now: h.read, back: () => h.write(typed) })
  return undefined
}
/** …opened now, for a field that is made for it: what to write, once it is left. */
export function openText(h: Held, opened: string): (typed: string) => string | undefined {
  const was = h.slide ? openAt(h.store.doc, h.slide, h.el) : undefined
  return (typed) => settle(h, opened, typed, was)
}
/** A field that writes with every key. */
export function liveField(input: HTMLInputElement, h: Held & { live(v: string, final: boolean): void }): void {
  // what the deck said, and how the field shows that: it may be a value a field has no words for
  let agreed = h.read() ?? '', shown = input.value
  const go = (final: boolean): void => {
    const now = h.read(), typed = input.value, was = h.slide ? openAt(h.store.doc, h.slide, h.el) : undefined
    if (now === undefined) { // (the place is gone: what was in it before that is looked after, ownwords.ts)
      if (final && was && typed !== shown) tell.gone(leftOut(h.store.doc, was, [{ k: h.k, v: typed }], () => {}))
      return
    }
    const v = typed === shown ? now : now === agreed ? typed : mergeHeld(agreed, typed, now)
    if (v === null) { // both another: nothing of theirs is mixed with what is still being typed
      if (!final) return
      settle(h, agreed, typed, was)
      agreed = now; shown = input.value = now
      return
    }
    const at = input.selectionStart
    if (v !== now || final) h.live(v, final)
    agreed = h.read() ?? v // (a number field that is empty for a moment is 0 there)
    if (typed !== v && typed !== shown) { input.value = v; if (at !== null) { const to = caretIn(typed, v, at); input.setSelectionRange(to, to) } }
    shown = input.value
  }
  input.addEventListener('input', (e) => { if (!(e as InputEvent).isComposing) go(false) })
  input.addEventListener('compositionend', () => go(false))
  input.addEventListener('change', () => go(true))
}
/** A field that writes when it is left. */
export function holdField(input: HTMLInputElement, h: Held): void {
  let opened = h.read() ?? '', shown = input.value, was: Open | undefined
  let off: (() => void) | undefined
  const see = (): void => { was = (h.slide && openAt(h.store.doc, h.slide, h.el)) || was }
  const open = (): void => { const now = h.read() ?? ''; if (now !== opened) input.value = now; opened = now; shown = input.value; see() } // (it may show what was there when the panel was built)
  input.dataset.held = '' // (the panel is built anew: this one is left first, panels.ts)
  input.addEventListener('focus', () => {
    open(); off?.()
    off = h.store.on('doc', () => { if (!input.isConnected) off?.(); else if (!h.store.announcingLocal) see() })
  })
  input.addEventListener('blur', () => off?.())
  input.addEventListener('change', () => {
    const v = input.value === shown ? undefined : settle(h, opened, input.value, was)
    if (v !== undefined) h.write(v)
    if (h.read() !== undefined) { opened = ''; input.value = h.read()!; open() }
  })
}
