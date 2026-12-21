// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Version history for the OWNER FILE: the kernel's version timeline
// (kernel/src/autosave.ts addVersion / listVersions), the way slides keeps it,
// and a dialog to look back through it and restore the questions of one.
//
// Three rules hold here:
//
//   1. RESPONSES NEVER ROLL BACK. A restore goes through store.replaceDoc,
//      which keeps the live docId, key and responses (store.ts LIVE_ON_UNDO):
//      every response in the file now stays, including ones that arrived after
//      the version. Only the questions, pages, settings, quiz, title and
//      description come back, as ONE undoable step. The dialog says so.
//   2. NO PLAINTEXT WHILE SEALED (PLATFORM §4). While a password is set no
//      version is written or listed, and the ones an unprotected session left
//      are deleted (purge). The menu row says history is off.
//   3. OWNER FILE ONLY. A form copy and a collector never boot the owner, so
//      they never write a version and have no menu to offer one.
//
// Everything a version holds is the author's own text, but it is read back
// from browser storage, so it goes through the same gate as pasted JSON and is
// shown with textContent only.

import { addVersion, clearVersions, listVersions, type Snapshot } from '../../kernel/src/autosave.ts'
import { isBodySealed } from '../../kernel/src/save.ts'
import { createDialog } from '../../kernel/src/ui/dialog.ts'
import type { Menu } from '../../kernel/src/ui/menu.ts'
import { t, locale } from './i18n.ts'
import { questions, responseList, type FormDoc } from './model.ts'
import type { Store } from './store.ts'

/** At most one version per this long while editing; every save keeps one. */
const EVERY_MS = 120_000

export interface HistoryHost {
  store: Store
  /** A document from outside the file, made safe to restore, or null. */
  gate(json: string): FormDoc | null
  status(text: string, ms?: number): void
}

export interface History {
  /** Keep a version of the form as it is now. `force` skips the two-minute
   *  spacing (a save); either way nothing is kept while sealed or read-only,
   *  or when the newest version already holds these questions. */
  keep(force: boolean): void
  /** Delete every version of this form (a password was set, or the file
   *  opened sealed). */
  purge(): void
  /** The "Version history…" row of the owner's menu. */
  menuItem(menu: Menu): void
}

/** What a restore would change: everything but identity, key and responses. */
export function questionsKey(doc: FormDoc): string {
  const { responses: _r, collect: _c, collab: _cb, modified: _m, docId: _d, created: _cr, ...rest } = doc as FormDoc & { collab?: unknown }
  return JSON.stringify(rest)
}

// each string literal at its t() call, so the catalog sweep sees it
const questionCount = (n: number): string => (n === 1 ? t('1 question') : t('{n} questions', { n }))
const pageCount = (n: number): string => (n === 1 ? t('1 page') : t('{n} pages', { n }))
const responseCount = (n: number): string => (n === 1 ? t('1 response') : t('{n} responses', { n }))

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (text) n.textContent = text
  return n
}

/** "5 minutes ago", in the reader's language. */
export function relativeTime(at: number, now = Date.now()): string {
  const s = Math.round((at - now) / 1000)
  const steps: [Intl.RelativeTimeFormatUnit, number][] = [
    ['second', 60], ['minute', 60], ['hour', 24], ['day', 7], ['week', 4.35], ['month', 12], ['year', Infinity],
  ]
  let v = s
  let unit: Intl.RelativeTimeFormatUnit = 'second'
  for (const [u, size] of steps) {
    unit = u
    if (Math.abs(v) < size) break
    v = v / size
  }
  const lang = locale() === 'x-pseudo' ? 'en' : locale()
  try {
    return new Intl.RelativeTimeFormat(lang, { numeric: 'auto' }).format(Math.round(v), unit)
  } catch {
    return new Intl.RelativeTimeFormat('en', { numeric: 'auto' }).format(Math.round(v), unit)
  }
}

function absoluteTime(at: number): string {
  const lang = locale() === 'x-pseudo' ? 'en' : locale()
  const opts: Intl.DateTimeFormatOptions = { dateStyle: 'medium', timeStyle: 'short' }
  try { return new Intl.DateTimeFormat(lang, opts).format(at) } catch { return new Date(at).toLocaleString() }
}

interface Version { snap: Snapshot; doc: FormDoc; key: string }

export function versionHistory(host: HistoryHost): History {
  const { store } = host
  let lastAt = 0
  /** one write at a time, so two quick keeps cannot both pass the dedupe */
  let chain: Promise<void> = Promise.resolve()

  const writable = (): boolean => !store.readOnly && !isBodySealed()

  function keep(force: boolean): void {
    if (!writable()) return
    if (!force && Date.now() - lastAt < EVERY_MS) return
    lastAt = Date.now()
    const doc = store.doc
    const key = questionsKey(doc)
    chain = chain.then(async () => {
      // asked again when it runs: a password set meanwhile writes nothing
      if (isBodySealed()) return
      const newest = (await listVersions(doc.docId))[0]
      const held = newest && host.gate(newest.json)
      if (held && questionsKey(held) === key) return
      await addVersion(doc)
    }).catch(() => { /* best effort, like every other browser copy */ })
  }

  function purge(): void {
    const id = store.doc.docId
    chain = chain.then(() => clearVersions(id)).catch(() => {})
  }

  function menuItem(menu: Menu): void {
    if (isBodySealed()) {
      menu.item(t('Version history…'), () => {}, { hint: t('Version history is off while a password is set'), off: true })
      return
    }
    menu.item(t('Version history…'), () => { void open() }, {
      hint: t('Earlier questions this browser kept, to look at or restore'),
    })
  }

  async function open(): Promise<void> {
    await chain
    const raw = isBodySealed() ? [] : await listVersions(store.doc.docId)
    const versions: Version[] = []
    for (const snap of raw) {
      const doc = host.gate(snap.json)
      if (doc) versions.push({ snap, doc, key: questionsKey(doc) })
    }
    const nowKey = questionsKey(store.doc)

    const body = el('div', 'fm-dialog fm-vh')
    body.dataset.versionHistory = ''
    body.append(el('p', 'fm-vh-note', t('Restoring brings back the questions only. Every response in this file stays, including responses that arrived after that version.')))

    const close = el('button', 'fm-bar-btn', t('Close'))
    close.type = 'button'
    const restore = el('button', 'fm-bar-btn fm-primary', t('Restore this version'))
    restore.type = 'button'
    restore.dataset.restoreVersion = ''
    restore.disabled = true

    let chosen: Version | null = null

    if (!versions.length) {
      body.append(el('p', 'fm-vh-empty', t('No versions yet. This browser keeps one as you edit, at most every two minutes, and one each time you save.')))
    } else {
      const panes = el('div', 'fm-vh-panes')
      const list = el('div', 'fm-vh-list')
      list.setAttribute('role', 'listbox')
      list.setAttribute('aria-label', t('Saved versions'))
      const detail = el('div', 'fm-vh-detail')
      detail.setAttribute('aria-live', 'polite')
      detail.dataset.versionDetail = ''
      const rows: HTMLElement[] = []

      const select = (i: number, focus: boolean): void => {
        chosen = versions[i]
        rows.forEach((r, k) => {
          r.setAttribute('aria-selected', String(k === i))
          r.tabIndex = k === i ? 0 : -1
        })
        if (focus) rows[i].focus()
        rows[i].scrollIntoView?.({ block: 'nearest' })
        paintDetail(detail, chosen, chosen.key === nowKey)
        restore.disabled = store.readOnly || chosen.key === nowKey
      }

      versions.forEach((v, i) => {
        const row = el('div', 'fm-vh-row')
        row.setAttribute('role', 'option')
        row.dataset.version = String(i)
        const top = el('span', 'fm-vh-when')
        top.append(el('span', 'fm-vh-rel', relativeTime(v.snap.at)))
        if (i === 0) top.append(el('span', 'fm-vh-tag', t('Latest')))
        if (v.key === nowKey) top.append(el('span', 'fm-vh-tag fm-vh-same', t('Same as now')))
        const abs = el('time', 'fm-vh-abs', absoluteTime(v.snap.at))
        abs.dateTime = new Date(v.snap.at).toISOString()
        const counts = el('span', 'fm-vh-counts', [
          questionCount(questions(v.doc).length), pageCount(v.doc.pages.length), responseCount(responseList(v.doc).length),
        ].join(' · '))
        const name = el('span', 'fm-vh-name', v.doc.title || t('Untitled form'))
        name.dir = 'auto'
        row.append(top, name, abs, counts)
        row.addEventListener('click', () => select(i, true))
        rows.push(row)
        list.append(row)
      })
      list.addEventListener('keydown', (e) => {
        const at = rows.indexOf(document.activeElement as HTMLElement)
        if (at < 0) return
        let to = -1
        if (e.key === 'ArrowDown') to = Math.min(rows.length - 1, at + 1)
        else if (e.key === 'ArrowUp') to = Math.max(0, at - 1)
        else if (e.key === 'Home') to = 0
        else if (e.key === 'End') to = rows.length - 1
        else if (e.key === 'Enter' && !restore.disabled) { e.preventDefault(); restore.click(); return }
        if (to < 0) return
        e.preventDefault()
        select(to, true)
      })
      panes.append(list, detail)
      body.append(panes)
      select(0, false)
    }
    body.append(el('p', 'fm-vh-fine', t('Versions are kept only in this browser, never in the file and never online.')))

    const d = createDialog({ title: t('Version history'), content: body, actions: [close, restore] })
    close.onclick = () => d.close()
    restore.onclick = () => {
      const v = chosen
      if (!v || store.readOnly) return
      d.close()
      // replaceDoc: one undoable step, the live identity, key and responses kept
      store.replaceDoc(v.doc)
      host.status(t('Restored the version from {when}. Every response stayed; Undo brings the newer questions back.', { when: absoluteTime(v.snap.at) }), 9000)
    }
    d.open()
    d.card.classList.add('fm-vh-card')
    // the chosen row, not the first button, is where the keyboard starts
    body.querySelector<HTMLElement>('.fm-vh-row[aria-selected="true"]')?.focus()
  }

  return { keep, purge, menuItem }
}

/** The read-only summary of one version: author text, as text only. */
function paintDetail(into: HTMLElement, v: Version, same: boolean): void {
  const doc = v.doc
  const out: HTMLElement[] = []
  const title = el('h3', 'fm-vh-title', doc.title || t('Untitled form'))
  title.dir = 'auto'
  out.push(title)
  if (doc.description) {
    const p = el('p', 'fm-vh-desc', doc.description)
    p.dir = 'auto'
    out.push(p)
  }
  out.push(el('p', 'fm-vh-counts', [questionCount(questions(doc).length), pageCount(doc.pages.length)].join(' · ')))
  if (same) out.push(el('p', 'fm-vh-same-note', t('These are the questions the form has now.')))
  const pages = el('ol', 'fm-vh-pages')
  doc.pages.forEach((page, i) => {
    const li = el('li', 'fm-vh-page')
    const name = el('span', 'fm-vh-page-name', page.title || t('Page {n}', { n: i + 1 }))
    name.dir = 'auto'
    li.append(name)
    const items = el('ol', 'fm-vh-items')
    for (const item of page.items) {
      if (item.type === 'note') continue
      const q = el('li', '', item.label || t('Untitled question'))
      q.dir = 'auto'
      items.append(q)
    }
    if (items.childElementCount) li.append(items)
    pages.append(li)
  })
  out.push(pages)
  into.replaceChildren(...out)
}
