// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Password protection for the OWNER FILE (docs/PLATFORM.md §4).
//
// An owner file holds people's answers. With a password, the kernel writes the
// `bento/enc` envelope into the plaintext #bento-doc block on every save, and
// this module is the part of that a person sees: the gate on open, the three
// menu items, and the one-time suggestion when the first answer arrives.
//
// The password itself lives in the kernel (setEncryptionPassword) and nowhere
// in this module after the dialog closes. It is never on window.bento.
//
// THE FORM COPY IS NOT THIS MODULE'S BUSINESS, on purpose: it is written
// through the plain path in main.ts, because the people answering must be able
// to open it and must never be handed the owner's password.

import {
  decryptEnvelope, setEncryptionPassword, isEncryptionActive, isBodySealed, type EncEnvelope,
} from '../../kernel/src/save.ts'
import { clearRecovery, clearVersions } from '../../kernel/src/autosave.ts'
import { lsGet, lsSet } from '../../kernel/src/storage.ts'
import { createDialog } from '../../kernel/src/ui/dialog.ts'
import type { Menu } from '../../kernel/src/ui/menu.ts'
import { t } from './i18n.ts'

function h<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (text) n.textContent = text
  return n
}

const button = (label: string, cls = ''): HTMLButtonElement => {
  const b = h('button', `fm-bar-btn${cls ? ' ' + cls : ''}`, label)
  b.type = 'button'
  return b
}

/** A line of text that is read out when it changes. */
const problemLine = (): HTMLElement => {
  const p = h('p', 'fm-dialog-problem')
  p.setAttribute('role', 'alert')
  p.setAttribute('aria-live', 'assertive')
  return p
}

// ───────────────────────────────────────────────────────────── the gate

/**
 * Ask for the password, decrypt, hand the plaintext to `opened`.
 *
 * Nothing about the form is on screen or in the tab's title until then: all
 * this code has is ciphertext. A wrong password asks again. Whatever `opened`
 * does with the plaintext (boot it, or refuse it) the gate is gone by then, and
 * it is `opened` that decides whether the password is kept: see main.ts.
 */
export function passwordGate(env: EncEnvelope, opened: (json: string, password: string) => void): void {
  document.title = 'bento/form'
  document.getElementById('bento-splash')?.remove()
  const wrap = h('div', 'fm-gate')
  wrap.dataset.gate = ''
  const card = h('form', 'fm-gate-card fm-dialog')
  const label = h('label', 'fm-field-label', t('Password'))
  label.htmlFor = 'fm-gate-password'
  const input = h('input', 'fm-field')
  input.id = label.htmlFor
  input.type = 'password'
  input.autocomplete = 'current-password'
  const go = button(t('Unlock'), 'fm-primary')
  go.type = 'submit'
  const err = problemLine()
  card.append(
    h('h1', '', t('This form is locked')),
    h('p', '', t('Enter the password to open it.')),
    label, input, err, go,
  )
  wrap.append(card)
  document.getElementById('app')!.replaceChildren(wrap)
  input.focus()

  let busy = false
  card.addEventListener('submit', (e) => {
    e.preventDefault()
    const pass = input.value
    if (!pass || busy) return
    busy = true
    go.disabled = true
    err.textContent = ''
    void decryptEnvelope(env, pass).then((json) => {
      busy = false
      go.disabled = false
      if (json === null) {
        err.textContent = t('That password did not open this form. Try again.')
        input.select()
        return
      }
      wrap.remove()
      opened(json, pass)
    })
  })
}

// ───────────────────────────────────────────────────────────── the owner's side

export interface PasswordHost {
  docId(): string
  /** a file that cannot be saved over has no use for a password change */
  readOnly(): boolean
  /** where the suggestion is shown */
  notices: HTMLElement
  /** The file on disk no longer matches what a save would write: mark the
   *  form unsaved, repaint, and say `say`. */
  changed(say: string): void
}

export interface PasswordFeature {
  /** "Set password…", or "Change password…" and "Remove password…". */
  menuItems(menu: Menu): void
  /** Call when an import ADDED a response. */
  responseArrived(): void
}

/** Browser storage, per document: the suggestion was answered, do not repeat it. */
const askedKey = (docId: string): string => `bento-form-password-asked-${docId}`

export function passwordFeature(host: PasswordHost): PasswordFeature {
  let suggestion: HTMLElement | null = null
  const dropSuggestion = (): void => { suggestion?.remove(); suggestion = null }

  /** Set or change: typed twice, and the one thing to know before doing it. */
  function openSet(changing: boolean): void {
    const body = h('div', 'fm-dialog')
    body.append(h('p', '', t('A lost password cannot be recovered by anyone. Without it, this file and the answers in it cannot be opened.')))
    const field = (text: string): HTMLInputElement => {
      const label = h('label', 'fm-field-label', text)
      const input = h('input', 'fm-field')
      input.type = 'password'
      input.autocomplete = 'new-password'
      label.append(input)
      body.append(label)
      return input
    }
    const a = field(changing ? t('New password') : t('Password'))
    const b = field(t('Type it again'))
    const err = problemLine()
    body.append(err)
    const cancel = button(t('Cancel'))
    const ok = button(changing ? t('Change password') : t('Set password'), 'fm-primary')
    const d = createDialog({
      title: changing ? t('Change the password') : t('Set a password'),
      content: body, actions: [cancel, ok], dismissOnBackdrop: false,
    })
    const go = (): void => {
      if (!a.value) { err.textContent = t('Enter a password.'); a.focus(); return }
      if (a.value !== b.value) { err.textContent = t('The two passwords do not match.'); b.focus(); return }
      setEncryptionPassword(a.value)
      // What an unprotected session left in the browser is plaintext: delete
      // it, the recovery copy and every version (PLATFORM §4). Nothing is
      // written there again while a password is set.
      void clearRecovery(host.docId())
      void clearVersions(host.docId())
      lsSet(askedKey(host.docId()), '1')
      dropSuggestion()
      d.close()
      host.changed(changing
        ? t('Password changed. It applies from the next save.')
        : t('Password set. It applies from the next save.'))
    }
    cancel.onclick = () => d.close()
    ok.onclick = go
    for (const i of [a, b]) i.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); go() } }
    d.open()
    a.focus()
  }

  function openRemove(): void {
    const body = h('div', 'fm-dialog')
    body.append(h('p', '', t('The next save writes this file without a password: anyone who has the file can read the answers in it.')))
    const cancel = button(t('Cancel'))
    const ok = button(t('Remove password'), 'fm-primary')
    const d = createDialog({ title: t('Remove the password?'), content: body, actions: [cancel, ok], dismissOnBackdrop: false })
    cancel.onclick = () => d.close()
    ok.onclick = () => {
      setEncryptionPassword(null)
      d.close()
      host.changed(t('Password removed. The next save writes this file unprotected.'))
    }
    d.open()
    cancel.focus()
  }

  return {
    menuItems(menu: Menu): void {
      const off = host.readOnly()
      if (isEncryptionActive()) {
        menu.item(t('Change password…'), () => openSet(true), { off })
        menu.item(t('Remove password…'), () => openRemove(), { off })
      } else if (!isBodySealed()) {
        // (sealed some other way than by a password: there is none to set over it)
        menu.item(t('Set password…'), () => openSet(false), { hint: t('Encrypt this file and the answers in it'), off })
      }
    },

    /**
     * Suggest a password once the file holds somebody's answers. A suggestion,
     * never a requirement, and asked once per form: either button is an answer.
     */
    responseArrived(): void {
      if (suggestion || isBodySealed() || host.readOnly()) return
      const key = askedKey(host.docId())
      if (lsGet(key)) return
      const n = h('div', 'fm-notice')
      n.dataset.passwordSuggestion = ''
      n.setAttribute('role', 'status')
      const set = button(t('Set password…'), 'fm-primary')
      const later = button(t('Not now'))
      set.onclick = () => { lsSet(key, '1'); dropSuggestion(); openSet(false) }
      later.onclick = () => { lsSet(key, '1'); dropSuggestion() }
      n.append(h('span', '', t('This file now holds people\'s answers. Set a password to protect it.')), set, later)
      suggestion = n
      host.notices.append(n)
    },
  }
}
