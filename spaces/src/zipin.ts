// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// A ZIP reader for an archive somebody else made: a Notion export, dropped on
// the window as it downloaded.
//
// WHY NOT kernel/src/convert/zip.ts readZip AS IT STANDS. That reader is right
// for what it was written for — an .xlsx, a few dozen parts, all of them wanted
// — and wrong in four ways for an export of a whole workspace:
//
//  · it inflates EVERY entry before returning, so a 300 MB export with one
//    note we want costs 300 MB of memory and the time to inflate it;
//  · one bad entry refuses the whole archive, where an export with one
//    damaged image should still bring its 400 notes in and SAY which file it
//    left behind;
//  · it has no bound on the entry COUNT or on the TOTAL, only per entry, so
//    a million tiny entries or ten thousand 200 MB ones are both accepted;
//  · it does not look at names at all, and a name here becomes a page path:
//    `../../x`, `/etc/x`, `C:\x` and a NUL are all legal ZIP entry names.
//
// So this file reads the CENTRAL DIRECTORY itself (the same decision readZip
// records: the central directory has the true sizes, the local header only
// says where the data starts), checks every bound BEFORE a byte is inflated,
// and inflates lazily, one wanted entry at a time, through the browser's own
// DecompressionStream — the primitive the compressed shell boots on, so it
// costs nothing to ship. The CRC is the kernel's.
//
// What a kernel reader would need to serve both callers is in the PR's
// kernel-needs note: a `{ maxEntries, maxTotal, want }` option and per-entry
// errors. Until that lands, this is the spaces-side reader.

import { crc32 } from '../../kernel/src/convert/zip.ts'

/** A refusal of the whole archive — it is not a ZIP, or not one we will read. */
export class ZipRefused extends Error {
  // a plain field, not a parameter property: node's strip-only TypeScript
  // (the rig loads this file directly) refuses the shorthand
  code: 'not-zip' | 'too-many' | 'too-large' | 'damaged'
  constructor(code: ZipRefused['code'], message: string) {
    super(message)
    this.name = 'ZipRefused'
    this.code = code
  }
}

/** Why one entry was left out. The editor words each one for the report. */
export type ZipSkip = 'unsafe-path' | 'encrypted' | 'method' | 'bomb' | 'too-large' | 'damaged' | 'budget'

export interface ZipLimits {
  /** entries in the central directory; more and the archive is refused */
  maxEntries: number
  /** the sum of what the wanted entries DECLARE they inflate to */
  maxTotal: number
  /** one entry's inflated size */
  maxEntry: number
  /** declared inflated ÷ compressed, above which an entry is a bomb suspect */
  maxRatio: number
}

/**
 * The defaults. A real Notion export of a large workspace is a few thousand
 * entries and a few hundred MB, mostly images; these sit well above that and
 * well below what a browser tab survives.
 */
export const ZIP_LIMITS: ZipLimits = {
  maxEntries: 20000,
  maxTotal: 768 * 1024 * 1024,
  maxEntry: 128 * 1024 * 1024,
  // DEFLATE tops out near 1032:1; real text compresses 3-10:1 and a page of
  // repeated characters perhaps 200:1. A declared ratio past this is not a
  // document, it is a test of how much memory we will hand over.
  maxRatio: 400,
}

export interface ZipItem {
  /** the entry's path, checked and normalised (see safeEntryPath) */
  path: string
  /** what the central directory says it inflates to */
  size: number
  /** inflate and verify — only called for entries the caller wants */
  read(): Promise<Uint8Array>
}

export interface ZipListing {
  items: ZipItem[]
  skipped: Array<{ path: string; reason: ZipSkip }>
}

const SIG_LOCAL = 0x04034b50
const SIG_CD = 0x02014b50
const SIG_EOCD = 0x06054b50

/**
 * An entry name → a relative path we will use, or null to refuse it.
 *
 * Refused: absolute paths (`/x`, `\x`, `C:x`), any `..` segment, control
 * characters (NUL truncates a name in half the world's C code and means
 * nothing good here), and names longer than any real export writes. Backslash
 * is a separator — Windows zip tools write it — so it is normalised, not
 * refused. Empty and `.` segments collapse. A directory entry (trailing `/`)
 * returns '' and is simply not a file.
 */
export function safeEntryPath(name: string): string | null {
  if (name.length > 1024) return null
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(name)) return null
  const n = name.replace(/\\/g, '/')
  if (n.startsWith('/') || /^[A-Za-z]:/.test(n)) return null
  const out: string[] = []
  for (const seg of n.split('/')) {
    if (!seg || seg === '.') continue
    if (seg === '..') return null
    out.push(seg)
  }
  return out.join('/')
}

const u16 = (v: DataView, at: number): number => v.getUint16(at, true)
const u32 = (v: DataView, at: number): number => v.getUint32(at, true)

/** Inflate raw DEFLATE, aborting the moment output passes `cap` bytes — so a
 *  bomb that under-declares its size never gets its output allocated. */
async function inflateCapped(raw: Uint8Array, cap: number): Promise<Uint8Array> {
  const stream = new Blob([raw as BlobPart]).stream()
    .pipeThrough(new DecompressionStream('deflate-raw') as unknown as ReadableWritablePair<Uint8Array, Uint8Array>)
  const reader = stream.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    if (!value) continue
    total += value.length
    if (total > cap) {
      await reader.cancel().catch(() => {})
      throw new Error('bomb')
    }
    chunks.push(value)
  }
  const out = new Uint8Array(total)
  let at = 0
  for (const c of chunks) { out.set(c, at); at += c.length }
  return out
}

/**
 * List an archive's files, bounded, without inflating any of them.
 *
 * `want` decides which entries are kept at all — an entry it declines costs
 * nothing and counts against no budget. ZIP64 archives (over 65,535 entries or
 * 4 GB) are refused outright: both are past every limit above anyway.
 */
export function listZip(bytes: Uint8Array, want: (path: string) => boolean, limits: ZipLimits = ZIP_LIMITS): ZipListing {
  if (bytes.length < 22) throw new ZipRefused('not-zip', 'too small to be a ZIP archive')
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let eocd = -1
  for (let i = bytes.length - 22, min = Math.max(0, bytes.length - 22 - 0xffff); i >= min; i--) {
    if (u32(v, i) === SIG_EOCD) { eocd = i; break }
  }
  if (eocd < 0) throw new ZipRefused('not-zip', 'no ZIP central directory')
  const count = u16(v, eocd + 10)
  const cdOffset = u32(v, eocd + 16)
  if (count === 0xffff || cdOffset === 0xffffffff) throw new ZipRefused('too-large', 'ZIP64 archive')
  if (count > limits.maxEntries) throw new ZipRefused('too-many', `${count} entries`)

  const items: ZipItem[] = []
  const skipped: ZipListing['skipped'] = []
  const seen = new Set<string>()
  let total = 0
  let p = cdOffset
  for (let i = 0; i < count; i++) {
    if (p + 46 > bytes.length || u32(v, p) !== SIG_CD) throw new ZipRefused('damaged', 'central directory damaged')
    const flags = u16(v, p + 8)
    const method = u16(v, p + 10)
    const crc = u32(v, p + 16)
    const csize = u32(v, p + 20)
    const usize = u32(v, p + 24)
    const nameLen = u16(v, p + 28)
    const extraLen = u16(v, p + 30)
    const commentLen = u16(v, p + 32)
    const local = u32(v, p + 42)
    if (p + 46 + nameLen > bytes.length) throw new ZipRefused('damaged', 'central directory damaged')
    // UTF-8 whatever the flag says: CP437 names are a DOS-era corner and every
    // tool that writes exports today writes UTF-8. `fatal: false` turns a bad
    // byte into U+FFFD rather than an exception.
    const rawName = new TextDecoder('utf-8').decode(bytes.subarray(p + 46, p + 46 + nameLen))
    p += 46 + nameLen + extraLen + commentLen

    const path = safeEntryPath(rawName)
    if (path === null) { skipped.push({ path: rawName.slice(0, 200), reason: 'unsafe-path' }); continue }
    if (!path || rawName.endsWith('/')) continue          // a directory entry
    // two entries with one name: the first wins, as a file system would
    const key = path.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    if (!want(path)) continue
    if (flags & 1) { skipped.push({ path, reason: 'encrypted' }); continue }
    if (method !== 0 && method !== 8) { skipped.push({ path, reason: 'method' }); continue }
    if (usize > limits.maxEntry) { skipped.push({ path, reason: 'too-large' }); continue }
    if (method === 8 && usize > 1024 * 1024 && usize > csize * limits.maxRatio) {
      skipped.push({ path, reason: 'bomb' }); continue
    }
    if (method === 0 && csize !== usize) { skipped.push({ path, reason: 'damaged' }); continue }
    if (total + usize > limits.maxTotal) { skipped.push({ path, reason: 'budget' }); continue }
    total += usize

    items.push({
      path,
      size: usize,
      read: async () => {
        if (local + 30 > bytes.length || u32(v, local) !== SIG_LOCAL) throw new Error('damaged')
        const dataAt = local + 30 + u16(v, local + 26) + u16(v, local + 28)
        if (dataAt + csize > bytes.length) throw new Error('damaged')
        const raw = bytes.subarray(dataAt, dataAt + csize)
        // the DECLARED size is the cap: a real entry inflates to exactly it
        const data = method === 0 ? raw.slice() : await inflateCapped(raw, usize)
        if (data.length !== usize) throw new Error('damaged')
        if (crc32(data) !== crc) throw new Error('damaged')
        return data
      },
    })
  }
  return { items, skipped }
}
