// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The owner's view of a signature and a file.
//
// Rules this module holds:
//
//   1. A SIGNATURE IS DRAWN FROM NUMBERS. The stored text goes through
//      attach.ts parseSigPath (a strict grammar) and the picture is built with
//      createElementNS from the numbers it read; anything else is no
//      signature. A typed name is the textContent of an SVG text node.
//   2. A FILE IS NEVER OPENED HERE. It is a name, a size and a Download
//      button; the download is application/octet-stream under a safe name,
//      so the browser saves it and never renders it inline.

import { t } from './i18n.ts'
import type { Item, Response } from './model.ts'
import { answerOf } from './results.ts'
import { b64ToBytes, parseSigPath, readFile, safeDownloadName, typedName, type FileData } from './attach.ts'
import { sigArt, sizeText } from './fillattach.ts'

function h<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  if (text !== undefined) e.textContent = text
  return e
}

/** What a table cell or a summary line says, as text. */
export function attachText(item: Item, r: Response): string {
  const a = answerOf(item, r)
  if (a === undefined) return ''
  if (item.type === 'signature') {
    const name = typedName(a)
    return name === null ? t('Signed') : t('Signed by typing: {name}', { name })
  }
  const f = readFile(a)
  return f ? `${f.name} (${sizeText(f.size)})` : ''
}

/** Save a file answer: bytes as they came, never shown (rule 2). */
export function downloadAnswer(f: FileData): void {
  const url = URL.createObjectURL(new Blob([b64ToBytes(f.data)], { type: 'application/octet-stream' }))
  const a = document.createElement('a')
  a.href = url
  a.download = safeDownloadName(f.name)
  a.rel = 'noopener'
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 5000)
}

/** A signature as a picture with its words beside it (rule 1). */
function signatureNode(item: Item, r: Response): HTMLElement | null {
  const a = answerOf(item, r)
  if (a === undefined) return null
  const box = h('figure', 'fm-res-sig')
  box.dataset.sig = r.rid
  box.append(sigArt(parseSigPath(a), typedName(a)), h('figcaption', 'fm-res-sr', attachText(item, r)))
  return box
}

/** A file: its name, its size, and the button that saves it (rule 2). */
function fileNode(item: Item, r: Response): HTMLElement | null {
  const f = readFile(answerOf(item, r))
  if (!f) return null
  const box = h('div', 'fm-res-file')
  const name = h('span', 'fm-res-file-name', f.name)
  name.dir = 'auto'
  const dl = h('button', 'fm-btn', t('Download'))
  dl.type = 'button'
  dl.dataset.k = `dl:${item.id}:${r.rid}`
  dl.setAttribute('aria-label', t('Download {name}', { name: f.name }))
  dl.addEventListener('click', () => downloadAnswer(f))
  box.append(name, h('span', 'fm-res-dim', sizeText(f.size)), dl)
  return box
}

/** The cell of a response for a signature or file question; null for any other. */
export function attachNode(item: Item, r: Response): HTMLElement | null {
  if (item.type === 'signature') return signatureNode(item, r)
  if (item.type === 'file') return fileNode(item, r)
  return null
}

/** The summary of a signature or file question: the newest answers, drawn. */
export function attachSummary(item: Item, rs: Response[], shown: number): Node[] {
  const got = rs.slice().reverse().map((r) => attachNode(item, r)).filter((n): n is HTMLElement => !!n)
  if (!got.length) return []
  const list = h('ul', item.type === 'signature' ? 'fm-res-sigs' : 'fm-res-files')
  for (const n of got.slice(0, shown)) {
    const li = h('li')
    li.append(n)
    list.append(li)
  }
  const out: Node[] = [list]
  if (got.length > shown) out.push(h('p', 'fm-res-dim', t('Showing the newest {shown} of {n}. The Responses tab has them all.', { shown, n: got.length })))
  return out
}
