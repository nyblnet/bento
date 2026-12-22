// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// "Send this form": the owner's answer to a hosted form's Send button, in a
// world with no server. A sheet that walks through the whole trip: save the
// form copy, the ways a file travels, the shared-device collector, how the
// answers come back, and the key fingerprint people can check the form by.
//
// NOTHING HERE TOUCHES THE NETWORK. It saves the copies the owner file already
// saves (main.ts does the writing) and copies one plain-text message to the
// clipboard. Every word of chrome goes through t(); every word the author
// typed (the title, a question's label) is set as textContent.

import { createDialog, type Dialog } from '../../kernel/src/ui/dialog.ts'
import { t } from './i18n.ts'
import { ITEM_TYPES, allItems, keyTravels, type FormDoc, type Item } from './model.ts'
import { lint, varsList } from './logic.ts'
import { paramOf } from './recall.ts'
import type { Lint } from './contract.ts'

export interface ShareHost {
  /** The owner file's document as it is now. */
  doc(): FormDoc
  /** Make the collection key if there is none yet; false when there is none. */
  ensureKey(): Promise<boolean>
  /** The key fingerprint of a public key ('' when it is not one). */
  fingerprint(pub: string): Promise<string>
  /** The file name the form copy will be offered under. */
  copyName(): string
  /** true while the owner file carries a password (the copy never does). */
  protectedOwner(): boolean
  /** Save the form copy (main.ts's own save). true once a file was written. */
  saveForm(): Promise<boolean>
  /** Save the shared-device collector. true once a file was written. */
  saveCollector(): Promise<boolean>
  /** true while this window holds a key no saved owner file holds yet. */
  keyUnsaved(): boolean
  /** A copy sealed to this key left the window by another way (the message). */
  keyShared(): void
  /** Close the sheet and open a tab. */
  goTo(tab: 'build' | 'results'): void
}

function h<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (text) n.textContent = text
  return n
}

function button(label: string, cls = ''): HTMLButtonElement {
  const b = h('button', `fm-bar-btn${cls ? ' ' + cls : ''}`, label)
  b.type = 'button'
  return b
}

const NAME_MAX = 60

/** The builder's warnings, in words that stand on their own outside it: a
 *  question is named by its label, or by its number when it has none. The
 *  sentences are the builder's own, so they read the same in both places. */
export function lintLines(doc: FormDoc): string[] {
  let found: Lint[] = []
  try { found = lint(doc) } catch { found = [] }
  const items = allItems(doc)
  const num = new Map<string, number>()
  let n = 0
  for (const i of items) if ((ITEM_TYPES as readonly string[]).includes(i.type) && i.type !== 'note') num.set(i.id, ++n)
  const kindOf = (i: Item): string =>
    !(ITEM_TYPES as readonly string[]).includes(i.type) ? t('Unknown item') : i.type === 'note' ? t('Text block')
      : i.type === 'hidden' ? t('Hidden field') : t('Question {n}', { n: num.get(i.id) ?? 0 })
  const nameOf = (i: Item): string => {
    if (i.type === 'hidden') return paramOf(i)
    const label = typeof i.label === 'string' ? i.label.trim().replace(/\s+/g, ' ') : ''
    if (!label) return kindOf(i)
    return label.length > NAME_MAX ? `${label.slice(0, NAME_MAX)}…` : label
  }
  return found.map((l) => {
    if (l.code === 'noQuestions') return t('This form has no questions yet')
    const item = l.item ? items.find((i) => i.id === l.item) : undefined
    const pageAt = l.item ? doc.pages.findIndex((p) => p.id === l.item) : -1
    const name = item ? nameOf(item) : pageAt >= 0 ? t('Page {n}', { n: pageAt + 1 }) : t('A question')
    // the later checks (validation, branching, calculations, recall), in the builder's words
    const ends = Array.isArray(doc.endings) ? doc.endings : []
    const ei = ends.findIndex((e) => e?.id === l.item)
    const endName = ei >= 0 ? (typeof ends[ei].title === 'string' && ends[ei].title!.trim()) || t('Ending {n}', { n: ei + 1 }) : ''
    const page = pageAt >= 0 ? name : t('A page')
    switch (l.code) {
      case 'badPattern': return t('{name} has a pattern that cannot be used, so answers are not checked against it', { name })
      case 'recallMissing':
        return l.item ? t('{name} recalls an answer to a question that does not exist', { name: endName || name }) : t('The confirmation message recalls an answer to a question that does not exist')
      case 'recallLater': return t('{name} recalls an answer that is not given until later', { name })
      case 'noParam': return t('{name} needs a name made of letters, digits, - or _', { name: t('Hidden field') })
      case 'paramTaken': return t('Another hidden field is already called {name}', { name })
      case 'flowMissing': return t('{name} goes to a page that no longer exists', { name: page })
      case 'flowBack': return t('{name} goes back to itself or an earlier page, which is ignored', { name: page })
      case 'flowCondMissing': return t('A rule after {name} depends on a question that no longer exists', { name: page })
      case 'flowCondLater': return t('A rule after {name} depends on a question that comes after that page', { name: page })
      case 'pageUnreachable': return t('No path through the form reaches {name}', { name: page })
      case 'endingCondMissing': return t('{name} depends on a question that no longer exists', { name: endName || name })
      case 'varMissing':
        return l.item ? t('{name} uses a calculation that does not exist', { name: endName || name }) : t('The confirmation message shows a calculation that does not exist')
      case 'varUnused': {
        const v = varsList(doc).find((x) => x.id === l.item)
        const vn = v && typeof v.name === 'string' && v.name.trim() ? v.name.trim() : t('A calculation')
        return t('No answer changes {name} yet', { name: vn })
      }
      case 'noLabel': return item ? t('{kind} has no label', { kind: kindOf(item) }) : t('{name} has no label', { name })
      case 'fewOptions':
        return item?.type === 'matrix' ? t('{name} needs at least two columns', { name }) : t('{name} needs at least two options', { name })
      case 'noRows': return t('{name} needs at least one row', { name })
      case 'condMissing': return t('{name} depends on a question that no longer exists', { name })
      case 'condLater': return t('{name} depends on a question that comes after it', { name })
      case 'condOption': return t('{name} depends on an answer that no longer exists', { name: endName || name })
      default: return t('{name} needs attention', { name })
    }
  })
}

/**
 * The invitation the owner pastes into an email or a chat, in the READER's
 * language (the owner's, who is reading the sheet). Plain text: the title,
 * what to do, the key fingerprint, how to send the answers back. It carries
 * nothing private: no key but the public one's short hash, and no answer.
 */
export function invitation(o: { title: string; fileName: string; fingerprint: string }): string {
  const lines = [
    o.title.trim() || t('Untitled form'),
    '',
    t('Please fill in this form. Open the file "{file}" in any web browser: it works offline and needs no account.', { file: o.fileName }),
    t('When you submit, you get a small response file or a code. Send it back to me the way this form reached you. Only I can open your answers.'),
  ]
  if (o.fingerprint) {
    // the words of the form copy's trust line (trust.ts), so the two read alike
    lines.push('', `${t('Key fingerprint:')} ${o.fingerprint}`)
    lines.push(t('The same fingerprint shows under the form\'s title, so you can check that it really comes from me.'))
  }
  return lines.join('\n')
}

/** Open the sheet. It reads the document afresh each time it is opened. */
export function openShareSheet(host: ShareHost): Dialog {
  const doc = host.doc()
  const body = h('div', 'fm-dialog fm-share')
  body.dataset.share = ''
  /** what the sheet's own buttons did, said inside the sheet (the bar's
   *  status line is behind the scrim) */
  const said = h('p', 'fm-share-said')
  said.setAttribute('role', 'status')
  said.setAttribute('aria-live', 'polite')

  const step = (n: number, title: string): HTMLElement => {
    const s = h('section', 'fm-share-step')
    const head = h('h3', 'fm-share-h')
    head.append(h('span', 'fm-share-n', String(n)), h('span', '', title))
    s.append(head)
    body.append(s)
    return s
  }

  // ── what still needs fixing: respondents would meet it
  const problems = lintLines(doc)
  if (problems.length) {
    const box = h('section', 'fm-share-lint')
    box.dataset.shareLint = ''
    box.append(h('p', 'fm-share-lint-h', t('Respondents would run into this. Fix it before you send the form:')))
    const ul = h('ul')
    for (const p of problems) ul.append(h('li', '', p))
    const fix = button(t('Fix in Build'))
    fix.dataset.shareBuild = ''
    fix.onclick = () => host.goTo('build')
    box.append(ul, fix)
    body.append(box)
  }

  // ── 1. the form copy
  const s1 = step(1, t('Save the form for respondents'))
  s1.append(h('p', '', t('The copy people fill in. It has the questions and the key that seals answers; it has no answers and nothing that opens them.')))
  const nameLine = h('p', 'fm-share-file')
  const fileCode = h('code', '', host.copyName())
  fileCode.dir = 'ltr'
  nameLine.append(h('span', '', t('File name:')), ' ', fileCode)
  s1.append(nameLine)
  if (host.protectedOwner()) {
    const p = h('p', 'fm-share-note', t('This file has a password; the form copy never does. The people answering must be able to open it, and it holds nothing the password protects.'))
    p.dataset.sharePassword = ''
    s1.append(p)
  }
  if (keyTravels(doc)) {
    const p = h('p', 'fm-share-note', t('This quiz shows the right answers as people go, so the answer key travels in the copy. Anyone who has the file can find it.'))
    p.dataset.shareKeyTravels = ''
    s1.append(p)
  }
  const saveForm = button(t('Save form copy…'), 'fm-primary')
  saveForm.dataset.shareSave = ''
  s1.append(saveForm)

  // ── 2. how it travels
  const s2 = step(2, t('Send it the way you send any file'))
  const ways = h('ul', 'fm-share-ways')
  for (const w of [
    t('As an email attachment.'),
    t('In a shared folder or a chat.'),
    t('On a USB stick, where there is no network.'),
    t('On any web host or intranet page: it is one file and needs no server.'),
  ]) ways.append(h('li', '', w))
  s2.append(ways)

  // ── 3. one shared device
  const s3 = step(3, t('Or collect on one shared device'))
  s3.append(h('p', '', t('For a kiosk, an event or a clinic: many people answer on one device, which cannot read what it collects.')))
  const saveCol = button(t('Save collector…'))
  saveCol.dataset.shareCollector = ''
  s3.append(saveCol)

  // ── 4. the way back
  const s4 = step(4, t('How the answers come back'))
  s4.append(h('p', '', t('Each person gets a small response file, or a code to copy, when they submit, and sends it back to you. Import them in Results; only this file can open them.')))
  const results = button(t('Go to Results'))
  results.dataset.shareResults = ''
  results.onclick = () => host.goTo('results')
  s4.append(results)

  // ── 5. the key fingerprint
  const s5 = step(5, t('The form key'))
  const fp = h('code', 'fm-share-fp')
  fp.dataset.shareFingerprint = ''
  fp.dir = 'ltr' // hex groups read left to right in a right-to-left sheet too
  s5.append(fp, h('p', '', t('Tell the people answering this key. Their copy shows it under the form\'s title, so they can check that the form really comes from you.')))

  const copyBtn = button(t('Copy message'))
  copyBtn.dataset.shareCopy = ''
  const close = button(t('Close'))
  body.append(said)

  const d = createDialog({ title: t('Send this form'), content: body, actions: [copyBtn, close] })
  close.onclick = () => d.close()

  // The key: minted here when there is none, as a save would (main.ts's
  // ensureKey). The buttons stay enabled while it is made, so the sheet opens
  // with focus on its first step (a disabled Save would send the kernel's
  // first-focusable to "Go to Results", scrolled past steps 1-3); a press that
  // comes before the key waits for it.
  fp.textContent = '…'
  const needKey = [saveForm, saveCol, copyBtn]
  const ready: Promise<string> = (async () => {
    const have = (await host.ensureKey()) || !!host.doc().collect?.pub
    const pub = host.doc().collect?.pub
    return have && pub ? host.fingerprint(pub) : ''
  })().catch(() => '')
  void ready.then((finger) => {
    if (!d.isOpen) return
    fp.textContent = finger
    if (finger) return
    said.textContent = t('This form has no key to seal answers with.')
    const lost = needKey.includes(document.activeElement as HTMLButtonElement)
    for (const b of needKey) b.disabled = true
    if (lost) close.focus()
  })

  const run = async (b: HTMLButtonElement, go: () => Promise<boolean>, done: () => string): Promise<void> => {
    b.disabled = true
    said.textContent = ''
    try {
      if (!(await ready)) { said.textContent = t('This form has no key to seal answers with.'); return }
      if (await go()) said.textContent = done()
    } finally {
      b.disabled = !(await ready)
    }
  }
  // the owner's own words for a copy that went out before the key was saved
  saveForm.onclick = () => {
    void run(saveForm, host.saveForm, () => host.keyUnsaved()
      ? t('Form copy saved. Now save this file too: it holds the key that opens the answers.')
      : t('Form copy saved. Send that file to the people who should answer.'))
  }
  saveCol.onclick = () => {
    void run(saveCol, host.saveCollector, () => host.keyUnsaved()
      ? t('Collector saved. Now save this file too: it holds the key that opens the answers.')
      : t('Collector saved. Open that file on the device people will use.'))
  }
  copyBtn.onclick = () => {
    void run(copyBtn, async () => {
      const text = invitation({ title: host.doc().title, fileName: host.copyName(), fingerprint: await ready })
      if (!navigator.clipboard) { said.textContent = t('The browser did not allow copying.'); return false }
      try { await navigator.clipboard.writeText(text) } catch { said.textContent = t('The browser did not allow copying.'); return false }
      host.keyShared()
      return true
    }, () => host.keyUnsaved()
      ? t('Message copied. Now save this file too: it holds the key that opens the answers.')
      : t('Message copied. Paste it where you send the form.'))
  }

  d.open()
  return d
}
