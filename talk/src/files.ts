// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// A message's files on screen, and a picked file on its way into a message.
//
// A FILE FROM A PEER IS BYTES, AND STAYS BYTES. This talk is one origin with
// its keys and its storage, so anything the browser would treat as a DOCUMENT
// of that origin is treated here as a download and nothing else:
//
//   · what a file IS is decided from its first bytes (imageType), never from
//     the name or the media type its sender wrote;
//   · only png, jpeg, gif, webp and avif are shown, in an <img>, from a blob:
//     URL made of our own bytes under the type we sniffed. An SVG is a
//     document that can carry script and reach out to the network, so it is
//     offered as a file like any other;
//   · AUDIO is played (webm, ogg, m4a, mp3, wav, by their first bytes:
//     audioType in audio.ts), in an <audio> element from a blob: URL typed
//     audio/* the same way. An <audio> element only decodes sound; the URL is
//     never navigated to, framed or linked (audio.ts says why that is safe).
//     Video stays a download;
//   · everything else is a row with ONE action, Download. The download is a
//     blob of type application/octet-stream behind an <a download>: the tab
//     never navigates to the bytes, no window is opened on them, and a browser
//     that ignores `download` is handed a type it saves rather than renders;
//   · A BENTO DOCUMENT IS DOWNLOAD-ONLY TOO. A `.bento.html` is a whole app.
//     Shown in a frame, or opened from a blob: URL, it would run as THIS
//     origin: with this talk's localStorage (the author id, the device key),
//     its IndexedDB, and on file:// every other local file's. So the card
//     reads the document's format and title out of the bytes as text
//     (the kernel's own block reader, no parser, no DOM) and offers the file;
//     it opens in its own app, from disk, as its own file.
//
// Names and titles are a peer's text: textContent, like everything in talk.

import { t } from './i18n.ts'
import { audioType } from './audio.ts'
import { dropPlayer, voicePlayer } from './voice.ts'
import { embeddedDocBlock } from '../../kernel/src/save.ts'
import {
  assetBytes, assetKey, bytesToAsset, cleanMime, fileRefusal, safeFileName, shownFileName,
  type FileRef, type NewFile, type TalkDoc,
} from './model.ts'

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] => {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (text) n.textContent = text
  return n
}

/** A size, in the reader's language. */
export function sizeText(n: number): string {
  if (n >= 1024 * 1024) return t('{n} MB', { n: String(Math.round(n / 1024 / 102.4) / 10) })
  if (n >= 1024) return t('{n} KB', { n: Math.round(n / 1024) })
  return t('{n} bytes', { n })
}

/**
 * The image type these bytes ARE, or null. Magic numbers only: the five
 * formats an <img> decodes and that cannot carry script. Deliberately not SVG.
 */
export function imageType(b: Uint8Array): string | null {
  const at = (i: number, s: string): boolean => [...s].every((c, j) => b[i + j] === c.charCodeAt(0))
  if (b.length < 12) return null
  if (b[0] === 0x89 && at(1, 'PNG\r\n\x1a\n')) return 'image/png'
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg'
  if (at(0, 'GIF87a') || at(0, 'GIF89a')) return 'image/gif'
  if (at(0, 'RIFF') && at(8, 'WEBP')) return 'image/webp'
  if (at(4, 'ftypavif') || at(4, 'ftypavis')) return 'image/avif'
  return null
}

/** What a `.bento.html` says it is, read from its bytes as TEXT. */
export interface BentoInfo { app: string; title: string; sealed: boolean }

/**
 * Is this file a bento document, and which? Its name must end `.bento.html`
 * AND its bytes must hold a document block whose `format` is a bento one. The
 * block is found with the kernel's string reader and read with JSON.parse:
 * nothing of the file is parsed as HTML, and nothing of it runs.
 */
export function bentoInfo(name: string, bytes: Uint8Array): BentoInfo | null {
  if (!/\.bento\.html$/i.test(name.trim())) return null
  let raw: unknown
  try {
    const block = embeddedDocBlock(new TextDecoder().decode(bytes))
    if (!block) return null
    raw = JSON.parse(block)
  } catch { return null }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const doc = raw as Record<string, unknown>
  const format = typeof doc.format === 'string' ? doc.format : ''
  if (!/^bento\/[a-z][a-z0-9-]{0,23}$/.test(format)) return null
  // a password-protected document says nothing about itself, by design
  if (format === 'bento/enc') return { app: 'bento', title: '', sealed: true }
  return { app: format, title: shownFileName(doc.title), sealed: false }
}

/** Read a picked, pasted or dropped file. Null: it could not be read. The
 *  size is checked by the caller BEFORE this, so a huge file is never read. */
export async function readFile(file: File): Promise<NewFile | null> {
  try {
    const bytes = new Uint8Array(await file.arrayBuffer())
    if (fileRefusal(bytes.length)) return null
    return {
      key: await assetKey(bytes),
      name: safeFileName(file.name),
      mime: cleanMime(file.type),
      size: bytes.length,
      dataUri: bytesToAsset(bytes),
    }
  } catch { return null }
}

/** Save bytes under a name. See the note at the top: always octet-stream,
 *  always <a download>, never a navigation. */
export function download(name: string, bytes: Uint8Array): void {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'application/octet-stream' }))
  const a = document.createElement('a')
  a.href = url
  a.download = safeFileName(name)
  a.rel = 'noopener'
  a.hidden = true
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 5000)
}

// One decode and one blob: URL per pool entry, for as long as the entry holds
// the same bytes. `uri` is the pool's own string, so a peer that rewrites a
// key gets a new decode, never the old picture.
interface Held { uri: unknown; bytes: Uint8Array | null; image: string | null; audio: string | null; url: string; info?: { name: string; is: BentoInfo | null } }
const held = new Map<string, Held>()

function hold(doc: TalkDoc, key: string): Held {
  const uri = doc.assets && Object.hasOwn(doc.assets, key) ? doc.assets[key] : undefined
  let h = held.get(key)
  if (h && h.uri === uri) return h
  if (h?.url) { dropPlayer(h.url); URL.revokeObjectURL(h.url) }
  const bytes = assetBytes(doc, key)
  const image = bytes ? imageType(bytes) : null
  const audio = bytes && !image ? audioType(bytes) : null
  const type = image ?? audio
  h = { uri, bytes, image, audio, url: bytes && type ? URL.createObjectURL(new Blob([bytes as BlobPart], { type })) : '' }
  held.set(key, h)
  return h
}

/** Let go of what the pool no longer holds. */
export function sweepFiles(doc: TalkDoc): void {
  for (const [key, h] of held) {
    if (doc.assets && Object.hasOwn(doc.assets, key) && doc.assets[key] === h.uri) continue
    if (h.url) { dropPlayer(h.url); URL.revokeObjectURL(h.url) }
    held.delete(key)
  }
}

/** What a row is redrawn on: which of a message's files this copy holds. */
export const fileStamp = (doc: TalkDoc, files: FileRef[]): unknown[] =>
  files.map((f) => [f.key, f.name, f.size, doc.assets && Object.hasOwn(doc.assets, f.key) ? String(doc.assets[f.key]).length : -1])

/** A message's files. `zoom` shows an image larger, in the page. */
export function fileList(doc: TalkDoc, files: FileRef[], zoom: (url: string, name: string, save: () => void) => void): HTMLElement {
  const box = el('div', 'tk-files')
  for (const [i, f] of files.entries()) {
    const name = shownFileName(f.name) || t('Unnamed file')
    const h = hold(doc, f.key)
    const bytes = h.bytes
    if (!bytes) {
      const row = el('div', 'tk-file tk-file-gone')
      const words = row.appendChild(el('div', 'tk-file-words'))
      words.appendChild(el('span', 'tk-file-name', name))
      words.appendChild(el('span', 'tk-file-sub', sizeText(f.size) + ' · ' + t('The bytes of this file are not in this copy.')))
      box.appendChild(row)
      continue
    }
    const save = (): void => download(f.name, bytes)
    if (h.url && h.audio) {
      box.appendChild(voicePlayer(h.url, name, sizeText(bytes.length), save))
      continue
    }
    if (h.url) {
      const b = el('button', 'tk-thumb')
      b.type = 'button'
      b.title = t('View {name}', { name })
      const img = el('img')
      img.src = h.url // a blob: of our own bytes, typed by what they are
      img.alt = name
      img.decoding = 'async'
      b.appendChild(img)
      b.onclick = () => zoom(h.url, name, save)
      b.dataset.ctl = 'file:' + i // focus survives a repaint (focuskeep.ts)
      box.appendChild(b)
      continue
    }
    // read once per name: a document can be megabytes, and rows are redrawn
    if (h.info?.name !== f.name) h.info = { name: f.name, is: bentoInfo(f.name, bytes) }
    const info = h.info.is
    const row = el('div', 'tk-file' + (info ? ' tk-file-bento' : ''))
    const words = row.appendChild(el('div', 'tk-file-words'))
    if (info) {
      // the card of a bento document: what it is, and Download. See the top.
      words.appendChild(el('span', 'tk-file-name', info.sealed ? t('Password-protected document') : info.title || name))
      words.appendChild(el('span', 'tk-file-sub', [info.app, name, sizeText(bytes.length)].join(' · ')))
    } else {
      const ext = /\.([A-Za-z0-9]{1,8})$/.exec(name)?.[1].toUpperCase()
      words.appendChild(el('span', 'tk-file-name', name))
      words.appendChild(el('span', 'tk-file-sub', (ext ?? t('File')) + ' · ' + sizeText(bytes.length)))
    }
    const dl = el('button', 'tk-btn', t('Download'))
    dl.type = 'button'
    dl.setAttribute('aria-label', t('Download {name}', { name }))
    dl.onclick = save
    dl.dataset.ctl = 'file:' + i // focus survives a repaint (focuskeep.ts)
    row.appendChild(dl)
    box.appendChild(row)
  }
  return box
}
