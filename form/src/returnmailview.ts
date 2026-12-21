// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The done screen's "Email my response to …" action (returnmail.ts builds
// the link). Its own module so fill.ts carries only two short call sites.
// Author text (the address, the title) reaches the page as textContent and
// the href only; nothing here is parsed as markup.

import { t } from './i18n.ts'
import { MAILTO_MAX, mailtoMax, returnAddress, returnMail, subjectTitle } from './returnmail.ts'
import type { FormDoc } from './model.ts'
import './returnmail.css'

function h<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  if (text !== undefined) e.textContent = text
  return e
}

export interface ReturnMailAction {
  /** the action, first in the row */
  link: HTMLAnchorElement
  /** a line under the row saying what will happen */
  note: HTMLParagraphElement
}

/**
 * The email action for a form copy's done screen, or null when the form names
 * no return address this build will offer. `saveFile` downloads the response
 * file; it runs first when the code is too long for an email link.
 */
export function returnMailAction(doc: FormDoc, code: string, saveFile: () => void): ReturnMailAction | null {
  const to = returnAddress(doc.settings)
  if (!to || !code) return null
  const title = subjectTitle(doc.title) || t('Untitled form')
  const max = mailtoMax(typeof navigator === 'undefined' ? undefined : navigator)
  const mail = returnMail(to, code, {
    subject: t('{title} — response', { title }),
    body: t('Here is my sealed response to “{title}”. Only the form’s owner can open it: paste this whole email into the form’s Results.', { title }),
    bodyFile: t('Here is my sealed response to “{title}”, as the attached response file. Only the form’s owner can open it: import the file in the form’s Results.', { title })
      + `\r\n\r\n${t('(Before sending: attach the response file that was just downloaded.)')}\r\n`,
  }, max)
  if (!mail) return null
  const link = h('a', 'fm-btn fm-primary fm-fill-mail', t('Email my response to {address}', { address: to }))
  link.href = mail.href
  link.dataset.returnMail = mail.viaFile ? 'file' : 'code'
  link.rel = 'noreferrer'
  if (mail.viaFile) link.addEventListener('click', () => saveFile())
  const note = h('p', 'fm-fill-mailnote', mail.viaFile
    ? max < MAILTO_MAX
      ? t('On this computer an email link cannot carry the response. The response file downloads first: attach it to the email before sending.')
      : t('This response is too long to fit in an email link. The response file downloads first: attach it to the email before sending.')
    : t('Your email app opens with the sealed code already in the message. Send it as it is; the email carries only sealed text.'))
  return { link, note }
}

/** The owner's preview: the same action, shown but not usable. */
export function returnMailDemo(doc: FormDoc): HTMLElement | null {
  const to = returnAddress(doc.settings)
  if (!to) return null
  const box = h('div', 'fm-fill-maildemo')
  const btn = h('button', 'fm-btn fm-primary fm-fill-mail', t('Email my response to {address}', { address: to }))
  btn.type = 'button'
  btn.disabled = true
  btn.dataset.returnMailDemo = ''
  box.append(btn, h('p', 'fm-fill-mailnote', t('In the form you send, this opens the respondent’s email app with their sealed response.')))
  return box
}
