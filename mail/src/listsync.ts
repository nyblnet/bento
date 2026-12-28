// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The conversation list, updated in place.
//
// An archive used to redraw the whole window of rows (two hundred of them)
// to take one away. syncRows keeps every row element whose conversation did
// not change, builds only the `dirty` ones, and moves nothing that is already
// where it belongs. A row whose conversation left the list collapses out
// (about 180 ms, Web Animations, nothing with prefers-reduced-motion): it is
// no longer a row from the first moment (no `mv-row` class, no key, inert),
// so the cursor, clicks and every query see the new list at once and the
// animation is only paint.
//
// Rows are built by the caller (mailview.ts rowFor), with textContent only.

const LEAVE_MS = 180;

export const reducedMotion = (): boolean => {
  try { return matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; }
};

const isLeaving = (n: Element | null): boolean => !!n && n.classList.contains('mv-row-leaving');
function live(n: Element | null): Element | null {
  while (n && isLeaving(n)) n = n.nextElementSibling;
  return n;
}

/** Take a row out of the list, with a short collapse unless motion is reduced. */
export function leave(row: HTMLElement): void {
  row.classList.remove('mv-row', 'mv-cursor', 'mv-open');
  row.classList.add('mv-row-leaving');
  delete row.dataset.key;
  row.removeAttribute('role');
  row.removeAttribute('aria-selected');
  row.setAttribute('aria-hidden', 'true');
  row.inert = true;
  if (reducedMotion() || typeof row.animate !== 'function') { row.remove(); return; }
  // The height is read in the next frame, when the layout is clean anyway:
  // reading it now would force a layout in the middle of the keypress.
  let done = false;
  const end = () => { if (!done) { done = true; row.remove(); } };
  requestAnimationFrame(() => {
    if (done || !row.isConnected) return;
    const h = row.offsetHeight;
    const a = row.animate(
      [{ height: `${h}px`, opacity: 0.5 }, { height: '0px', paddingTop: '0px', paddingBottom: '0px', borderBottomWidth: '0px', opacity: 0 }],
      { duration: LEAVE_MS, easing: 'cubic-bezier(.3,0,.2,1)', fill: 'forwards' });
    a.finished.then(end, end);
  });
  // a hidden tab runs no frames: never leave a ghost behind
  setTimeout(end, LEAVE_MS + 400);
}

/**
 * Make `box`'s rows be `items`, in order. `dirty` names the keys whose row
 * must be rebuilt (null: all of them). A row that is not wanted collapses out
 * when `gone(key)` (its conversation left the list), and is dropped at once
 * otherwise (it only fell outside the window). Anything else in the box (an
 * empty state, the Show more button) is removed: the caller adds what it needs.
 */
export function syncRows<T>(box: HTMLElement, items: T[], key: (item: T) => string, make: (item: T) => HTMLElement,
  dirty: Set<string> | null, gone: (key: string) => boolean): void {
  const have = new Map<string, HTMLElement>();
  for (const n of Array.from(box.children) as HTMLElement[]) {
    if (n.classList.contains('mv-row') && n.dataset.key) have.set(n.dataset.key, n);
    else if (!isLeaving(n)) n.remove();
  }
  const wanted = new Set<string>();
  for (const it of items) wanted.add(key(it));
  for (const [k, n] of have) {
    if (wanted.has(k)) continue;
    have.delete(k);
    if (gone(k)) leave(n); else n.remove();
  }
  let cur = live(box.firstElementChild);
  for (const it of items) {
    const k = key(it);
    let n = have.get(k);
    if (n && (dirty === null || dirty.has(k))) {
      const made = make(it);
      n.replaceWith(made);
      if (cur === n) cur = made;
      n = made;
    } else if (!n) n = make(it);
    if (n === cur) cur = live(n.nextElementSibling);
    else box.insertBefore(n, cur);
  }
}
