// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The trust line: the one sentence that says what is different about this form.
//
// Every copy carries the collection key's PUBLIC half, and only the owner file
// carries the private half (model.ts rule 2). So a respondent can be told, as a
// fact rather than a promise, that their answers are sealed to the form's
// owner, and be shown which key: a short fingerprint of `collect.pub` (seal.ts
// fingerprint). The owner's Results shows the same fingerprint, so the two can
// be compared by eye, over the phone or side by side, without trusting the
// channel the form copy travelled through.
//
// The fingerprint is a hash of the key, never the key, and never anything of a
// response. It is computed (WebCrypto, so a moment later) into a node that is
// already on the page: nothing waits for it.

import './trust.css'
import { t } from './i18n.ts'
import { fingerprint } from './seal.ts'

/** One promise per key: every redraw of fill mode or Results asks again. */
const cache = new Map<string, Promise<string>>()

export function keyFingerprint(pub: string | undefined): Promise<string> {
  if (!pub) return Promise.resolve('')
  let got = cache.get(pub)
  if (!got) {
    got = fingerprint(pub).catch(() => '')
    cache.set(pub, got)
  }
  return got
}

/** Fill `into` with "Key fingerprint: …" once it is known; left empty (and
 *  hidden) for a form with no key yet. */
function paintFingerprint(into: HTMLElement, pub: string | undefined): void {
  into.hidden = true
  into.dataset.keyFingerprint = ''
  void keyFingerprint(pub).then((fp) => {
    if (!fp) return
    into.dataset.keyFingerprint = fp
    const code = document.createElement('code')
    code.textContent = fp
    into.replaceChildren(t('Key fingerprint:'), ' ', code)
    into.hidden = false
  })
}

/** Under a form copy's or a collector's title: sealed to the owner, and to
 *  which key. */
export function trustLine(pub: string | undefined): HTMLElement {
  const p = document.createElement('p')
  p.className = 'fm-fill-mode fm-trust'
  p.dataset.trust = ''
  const lock = document.createElement('span')
  lock.className = 'fm-trust-lock'
  lock.setAttribute('aria-hidden', 'true')
  const fp = document.createElement('span')
  fp.className = 'fm-trust-fp'
  paintFingerprint(fp, pub)
  p.append(lock, t("Your answers are sealed: only the form's owner can read them."), ' ', fp)
  return p
}

/** The owner's side of the same comparison, for Results. */
export function ownerKeyLine(pub: string | undefined): HTMLElement {
  const p = document.createElement('p')
  p.className = 'fm-res-dim fm-trust-owner'
  p.dataset.ownerFingerprint = ''
  p.title = t('Respondents see the same fingerprint under the form. If it matches, their answers are sealed to this file.')
  paintFingerprint(p, pub)
  return p
}
