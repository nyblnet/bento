// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Staying at the end of a list while its images take their height.
//
// An image takes its height only once it is decoded, after the list has been
// scrolled. A reader who was at the end stays at the end. Growing fires no scroll
// event, so what is remembered here still says where the reader was before it.
//
// A SCRIPT'S OWN SCROLL FIRES ITS EVENT LATER, in the next frame, and an image can
// load in between: whoever scrolls a list says so (noteEnd). A `#m=` link that had
// just brought its message into view was otherwise taken for a reader at the end,
// and thrown back there, now and then.

const end = new WeakMap<HTMLElement, boolean>()

/** Remember whether `scroll` is at its end now. Call it after scrolling it. */
export function noteEnd(scroll: HTMLElement): void {
  end.set(scroll, scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 48)
}

/** Keep a reader of `scroll` who is at the end there as its images load. */
export function followImages(scroll: HTMLElement): void {
  end.set(scroll, true)
  scroll.addEventListener('scroll', () => noteEnd(scroll), { passive: true })
  // `load` does not bubble, so it is caught on the way down. Every icon drawn as
  // an inline <svg> fires one too, hundreds in a channel: they change no height.
  scroll.addEventListener('load', (e) => {
    if (e.target instanceof HTMLImageElement && end.get(scroll)) scroll.scrollTop = scroll.scrollHeight
  }, true)
}
