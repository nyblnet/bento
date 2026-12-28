// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
/**
 * Bars that lie over the page (an offer to restore, a notice) one under the other, in the order
 * they came. Called once, when the app starts: it follows them as they come and go, and as they
 * get higher (a narrower window, another text). The first one stays where its style puts it.
 */
export function stackBars(selector: string, parent: HTMLElement = document.body): void {
  const place = (): void => {
    let free = 0
    for (const bar of parent.querySelectorAll<HTMLElement>(`:scope > ${selector}`)) {
      sizes.observe(bar) // (again for the same one: nothing happens)
      bar.style.top = ''
      if (bar.offsetTop < free) bar.style.top = `${free}px`
      free = bar.offsetTop + bar.offsetHeight + 8
    }
  }
  const sizes = new ResizeObserver(place)
  new MutationObserver(place).observe(parent, { childList: true })
  addEventListener('resize', place)
  place()
}
