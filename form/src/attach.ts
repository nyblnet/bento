// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The two answers that are not words: a signature and a small file. Pure; no
// DOM. This file is part of the format (model.ts says what an answer is; this
// says what these two answers look like and how a stranger's copy of one is
// judged).
//
// Rules this module holds:
//
//   1. A SIGNATURE IS A STRING. Either path data in a fixed 600 x 200 box,
//      nothing but `M` and `L` and whole numbers ("M12 40L13 41…"), at most
//      SIG_MAX_CHARS; or SIG_TYPED followed by the name a person typed to
//      sign. A path never starts with "t", so the two cannot be confused.
//   2. A STRANGER'S PATH IS PARSED, NEVER PASSED ON. parseSigPath is a strict
//      grammar: anything that is not exactly that shape is no signature at
//      all. What is drawn from it is rebuilt from the numbers it read
//      (sigPath), so respondent text never reaches an attribute.
//   3. A FILE ANSWER IS SHAPED LIKE A GRID ANSWER (MatrixAnswer): every key a
//      safe id, every value a string of at most 64 characters or a list of at
//      most 200 of them. That is the shape an OLDER build's readAnswer keeps,
//      so a file sent to a form made with this build survives an import into
//      an owner file opened by an older one (which shows the question as a
//      note, and keeps the answer in the file until a newer build reads it).
//        { name: [64-char pieces of the file name],
//          type: the MIME type (or application/octet-stream),
//          size: the byte count, as decimal text,
//          d0, d1, …: the base64 of the bytes, in 64-character pieces,
//                     at most 200 pieces per key }
//   4. EVERY BOUND IS CHECKED BEFORE ANYTHING IS DECODED, and the whole
//      response stays under MAX_RESPONSE_BYTES: a file question takes at
//      most MAX_FILE_BYTES, and validate() refuses answers whose JSON would
//      not fit in one sealed response (logic.ts).

import { MAX_RESPONSE_BYTES } from './model.ts'
import type { Item, MatrixAnswer } from './model.ts'

// ───────────────────────────────────────────────────────────────── signature

/** The box a drawn signature lives in. */
export const SIG_W = 600
export const SIG_H = 200
/** The longest path a signature may be. */
export const SIG_MAX_CHARS = 16 * 1024
/** What starts a signature typed instead of drawn. */
export const SIG_TYPED = 'typed:'
/** The longest name typed to sign. */
export const SIG_MAX_NAME = 200

export type Point = [number, number]
export type Strokes = Point[][]

const COORD = '(0|[1-9]\\d{0,2})'
const SIG_RE = new RegExp(`^M${COORD} ${COORD}(?:[ML]${COORD} ${COORD})*$`)
const SEG_RE = new RegExp(`([ML])${COORD} ${COORD}`, 'g')

/** The strokes of a drawn signature, or null for anything that is not one
 *  exactly (rule 2). */
export function parseSigPath(v: unknown): Strokes | null {
  if (typeof v !== 'string' || v.length > SIG_MAX_CHARS || !SIG_RE.test(v)) return null
  const out: Strokes = []
  for (const m of v.matchAll(SEG_RE)) {
    const x = Number(m[2]), y = Number(m[3])
    if (x > SIG_W || y > SIG_H) return null
    if (m[1] === 'M') out.push([[x, y]])
    else out[out.length - 1].push([x, y])
  }
  return out.length ? out : null
}

const clampRound = (n: number, max: number): number =>
  Number.isFinite(n) ? Math.min(max, Math.max(0, Math.round(n))) : 0

/** Points closer than this to the last one kept add nothing a reader sees. */
const MIN_STEP = 2

/**
 * Strokes as path data: rounded into the box, near repeats dropped, a stroke
 * of one point drawn as a dot, and nothing past SIG_MAX_CHARS (the rest of an
 * enormous scribble is left out, never the start of it). '' for no strokes.
 */
export function sigPath(strokes: readonly (readonly (readonly number[])[])[]): string {
  let out = ''
  for (const stroke of strokes) {
    const pts: Point[] = []
    for (const p of stroke) {
      const q: Point = [clampRound(p[0], SIG_W), clampRound(p[1], SIG_H)]
      const last = pts[pts.length - 1]
      if (last && Math.hypot(q[0] - last[0], q[1] - last[1]) < MIN_STEP) continue
      pts.push(q)
    }
    if (!pts.length) continue
    // keep where the pen lifted, even when it was close to the last point kept
    const end = stroke[stroke.length - 1]
    const lift: Point = [clampRound(end[0], SIG_W), clampRound(end[1], SIG_H)]
    const tail = pts[pts.length - 1]
    if (pts.length > 1 && (lift[0] !== tail[0] || lift[1] !== tail[1])) pts.push(lift)
    if (pts.length === 1) pts.push(pts[0])
    // point by point, so a stroke that does not fit is cut where the budget
    // ends; a move with no line after it is left out
    let s = ''
    let n = 0
    for (const [x, y] of pts) {
      const seg = `${n ? 'L' : 'M'}${x} ${y}`
      if (out.length + s.length + seg.length > SIG_MAX_CHARS) break
      s += seg
      n++
    }
    if (n > 1) out += s
    if (n < pts.length) break
  }
  return out
}

/** Control characters, which no name holds, and the bidirectional controls,
 *  with which a stranger's text could show one thing and be another
 *  ("invoice\u202Efdp.exe" reads as "invoiceexe.pdf"). */
const UNSHOWN = /[\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g
const CONTROL = /[\u0000-\u001f\u007f]/

/** The answer for a name typed to sign: a pasted tab or a direction mark
 *  never makes a signature that the validator then refuses. */
export const typedSig = (name: string): string => `${SIG_TYPED}${name.replace(UNSHOWN, '').trim().slice(0, SIG_MAX_NAME)}`

/** The name in a typed signature, or null when it is not one. A stranger's
 *  direction marks are left out of what is shown. */
export function typedName(v: unknown): string | null {
  if (typeof v !== 'string' || !v.startsWith(SIG_TYPED)) return null
  const name = v.slice(SIG_TYPED.length)
  if (!name.trim() || name.length > SIG_MAX_NAME || CONTROL.test(name)) return null
  return name.replace(UNSHOWN, '').trim() || null
}

/** Whether a value is a signature: drawn or typed, exactly. */
export const isSignature = (v: unknown): v is string => parseSigPath(v) !== null || typedName(v) !== null

// ───────────────────────────────────────────────────────────────── file

/** The most one file question takes. With its encoding (about 1.4x) that
 *  leaves room in one sealed response for everything else asked. */
export const MAX_FILE_BYTES = 128 * 1024
export const MAX_FILE_NAME = 255
/** What the answers of one response may come to, as JSON: the sealed
 *  payload's bound less room for its id, time and revision. */
export const MAX_ANSWERS_BYTES = MAX_RESPONSE_BYTES - 512
/** Rule 3: what an older build keeps as one string, and as one list. */
const PIECE = 64
const PER_KEY = 200
const MAX_ACCEPT = 30
const OCTET = 'application/octet-stream'

export interface FileData {
  name: string
  type: string
  size: number
  /** the bytes, base64 */
  data: string
}

const MIME_RE = /^[a-z0-9][a-z0-9!#$&^_.+-]{0,30}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,30}$/i
const B64_RE = /^[A-Za-z0-9+/]*={0,2}$/
const SIZE_RE = /^(0|[1-9]\d{0,8})$/
const DATA_KEY = /^d(0|[1-9]\d{0,2})$/

const pieces = (s: string): string[] => {
  const out: string[] = []
  for (let i = 0; i < s.length; i += PIECE) out.push(s.slice(i, i + PIECE))
  return out
}

/** A file's name as it may be stored: no control or direction characters, no
 *  longer than MAX_FILE_NAME, and a name cut to fit keeps its extension (the
 *  question may accept files by it). */
export function cleanFileName(name: string): string {
  const s = name.replace(UNSHOWN, '').trim()
  if (s.length <= MAX_FILE_NAME) return s || 'file'
  const ext = /\.[^.]{1,16}$/.exec(s)?.[0] ?? ''
  // no half of a surrogate pair left at the cut
  return s.slice(0, MAX_FILE_NAME - ext.length).replace(/[\ud800-\udbff]$/, '') + ext
}

/** A MIME type as it may be stored: one an older build keeps (64 characters
 *  at most), or application/octet-stream. */
export const cleanMime = (type: string): string => (MIME_RE.test(type) ? type.toLowerCase() : OCTET)

/** The answer for a file (rule 3). */
export function encodeFile(f: FileData): MatrixAnswer {
  const out: MatrixAnswer = { name: pieces(cleanFileName(f.name)), type: cleanMime(f.type), size: String(f.size) }
  const all = pieces(f.data)
  for (let k = 0; k * PER_KEY < all.length; k++) out[`d${k}`] = all.slice(k * PER_KEY, (k + 1) * PER_KEY)
  return out
}

const isPieces = (v: unknown, max: number): v is string[] =>
  Array.isArray(v) && v.length <= max && v.every((x) => typeof x === 'string' && x.length <= PIECE)

/** A file answer read back, or null for anything that is not one exactly. */
export function readFile(v: unknown): FileData | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null
  const o = v as Record<string, unknown>
  const keys = Object.keys(o)
  if (keys.length > PER_KEY) return null
  let blocks = 0
  for (const k of keys) {
    if (k === 'name' || k === 'type' || k === 'size') continue
    if (!DATA_KEY.test(k)) return null
    blocks++
  }
  const { name, type, size } = o
  if (!isPieces(name, Math.ceil(MAX_FILE_NAME / PIECE)) || typeof type !== 'string' || typeof size !== 'string') return null
  if (!SIZE_RE.test(size) || !MIME_RE.test(type)) return null
  const n = Number(size)
  if (n > MAX_FILE_BYTES) return null
  const want = 4 * Math.ceil(n / 3)
  if (blocks !== Math.ceil(want / (PIECE * PER_KEY))) return null
  let data = ''
  for (let k = 0; k < blocks; k++) {
    const list = o[`d${k}`]
    if (!isPieces(list, PER_KEY)) return null
    data += list.join('')
    if (data.length > want) return null
  }
  const full = name.join('')
  if (!full || full.length > MAX_FILE_NAME || CONTROL.test(full)) return null
  if (data.length !== want || !B64_RE.test(data)) return null
  const pad = data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0
  if (data.length / 4 * 3 - pad !== n) return null
  // a stranger's direction marks are not shown, nor saved in a download name
  return { name: full.replace(UNSHOWN, '') || 'file', type, size: n, data }
}

/** The file types a question accepts, lower case: extensions (".pdf") and
 *  MIME types ("image/png", "image/*"). Empty: any file. */
export function acceptList(item: Item): string[] {
  if (!Array.isArray(item.accept)) return []
  const out: string[] = []
  for (const a of item.accept) {
    if (typeof a !== 'string') continue
    const s = a.trim().toLowerCase()
    // a MIME type no longer than one a file answer can store (cleanMime), or
    // a file of that type would be taken when picked and refused when sent
    if ((/^\.[a-z0-9][a-z0-9_-]{0,15}$/.test(s) || /^[a-z0-9]{1,31}\/\*$/.test(s) || MIME_RE.test(s)) && !out.includes(s)) out.push(s)
    if (out.length >= MAX_ACCEPT) break
  }
  return out
}

/** Read what an owner typed as the accepted types: commas or spaces between,
 *  a bare extension gains its dot. */
export function parseAccept(text: string): string[] {
  const list = text.split(/[\s,;]+/).filter(Boolean).map((s) => (/^[a-z0-9]+$/i.test(s) ? `.${s}` : s))
  return acceptList({ id: 'x', type: 'file', label: '', accept: list })
}

/** Whether a file of this name and type is one the question accepts. */
export function acceptsFile(item: Item, name: string, type: string): boolean {
  const list = acceptList(item)
  if (!list.length) return true
  const n = name.toLowerCase(), t = type.toLowerCase()
  return list.some((a) => (a.startsWith('.') ? n.endsWith(a) : a.endsWith('/*') ? t.startsWith(a.slice(0, -1)) : t === a))
}

/** The largest file a question takes, in bytes. */
export function fileMax(item: Item): number {
  const m = item.maxSize
  return typeof m === 'number' && Number.isInteger(m) && m >= 1 && m <= MAX_FILE_BYTES ? m : MAX_FILE_BYTES
}

/** What these answers come to as UTF-8 JSON: the bound a sealed response has. */
export const answersBytes = (answers: unknown): number => new TextEncoder().encode(JSON.stringify(answers) ?? '').length

// ───────────────────────────────────────────────────────────────── bytes

export function bytesToB64(bytes: Uint8Array): string {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}

export function b64ToBytes(b64: string): Uint8Array {
  const s = atob(b64)
  const out = new Uint8Array(s.length)
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i)
  return out
}

/** A name a download may safely carry: no folders, no control or reserved
 *  characters, no leading dot, not empty. */
export function safeDownloadName(name: string): string {
  const s = name.replace(UNSHOWN, '').replace(/[\u0000-\u001f\u007f<>:"/\\|?*]/g, '_').replace(/^[.\s]+/, '').trim().slice(0, 120)
  return s || 'file'
}

