// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// A dialog that shows a message must not go on showing it once it is gone: a
// message disappears while a dialog is open, or somebody deletes it.

import type { Store } from './store.ts'

/** Run `check` after every change to the talk, whoever made it, for as long as
 *  `body` is on the page. Call it once the dialog is open. */
export function whileOpen(store: Store, body: HTMLElement, check: () => void): void {
  const offs: Array<() => void> = []
  const run = (): void => {
    if (body.isConnected) check()
    else for (const off of offs.splice(0)) off()
  }
  offs.push(store.on('doc', run), store.on('remote', run))
}
