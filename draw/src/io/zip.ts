// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// A small ZIP reader for importers: the parts of an Office file (OPC), by
// name, and nothing else.
//
// The archive is untrusted, so this reads less than ZIP:
//
//   - Only the central directory is believed. Entries are found by name and
//     their bytes are read where the directory says; nothing is extracted,
//     so a name with `..`, a drive or a slash in front is only a name.
//   - Stored and deflated entries only. Encrypted, ZIP64 and split archives
//     are refused.
//   - Everything is BOUNDED: the number of entries, each entry's size, and one
//     budget for everything inflated, charged as it inflates. An entry that
//     claims more than deflate can give for its size is refused before a byte
//     is inflated, and one that gives more than it claimed is stopped there.
//   - Inflating is the browser's own DecompressionStream, fed a little at a
//     time, so a few kilobytes cannot build gigabytes before the budget sees
//     them (the reasoning is io/drawio.ts's INFLATE_STEP).
//
// No DOM: scripts/test-draw-vsdx.ts runs this code under node.

export class ZipError extends Error {
  code: 'not-zip' | 'damaged' | 'too-big' | 'encrypted'
  constructor(code: ZipError['code']) {
    super(code)
    this.code = code
  }
}

/** Most entries an archive may list. A Visio file has a few dozen. */
export const ZIP_MAX_ENTRIES = 5000
/** How much compressed data the decompressor is handed at a time. */
export const ZIP_STEP = 4096
/** Deflate's largest ratio is about 1,032 to 1. An entry that claims more
 *  cannot be honest. */
const MAX_RATIO = 1032

export interface ZipEntry {
  name: string
  method: number
  flags: number
  /** compressed and uncompressed sizes, as the directory says */
  csize: number
  usize: number
  /** where its local header starts */
  offset: number
}

/** The budget everything inflated from one file is charged to. */
export class ZipBudget {
  left: number
  constructor(left: number) { this.left = left }
  take(n: number): void {
    this.left -= n
    if (this.left < 0) throw new ZipError('too-big')
  }
}

const u16 = (b: Uint8Array, at: number): number => b[at] | (b[at + 1] << 8)
const u32 = (b: Uint8Array, at: number): number => (b[at] | (b[at + 1] << 8) | (b[at + 2] << 16) | (b[at + 3] << 24)) >>> 0

/** True when `b` begins like a ZIP archive. */
export const isZip = (b: Uint8Array): boolean => b.length >= 4 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04

/**
 * The archive's entries, keyed by their name in lower case (OPC part names
 * ignore case). When two entries share a name the first is kept.
 */
export function zipEntries(b: Uint8Array): Map<string, ZipEntry> {
  if (!isZip(b) || b.length < 22) throw new ZipError('not-zip')
  // the end record: 22 bytes, then a comment of at most 65,535
  let end = -1
  for (let at = b.length - 22; at >= Math.max(0, b.length - 22 - 65535); at--) {
    if (b[at] === 0x50 && b[at + 1] === 0x4b && b[at + 2] === 0x05 && b[at + 3] === 0x06) { end = at; break }
  }
  if (end < 0) throw new ZipError('damaged')
  const count = u16(b, end + 10)
  const size = u32(b, end + 12)
  const start = u32(b, end + 16)
  if (u16(b, end + 4) !== 0 || u16(b, end + 6) !== 0 || u16(b, end + 8) !== count) throw new ZipError('damaged') // split over disks
  if (count === 0xffff || start === 0xffffffff || size === 0xffffffff) throw new ZipError('too-big') // ZIP64
  if (count > ZIP_MAX_ENTRIES) throw new ZipError('too-big')
  if (start + size > end) throw new ZipError('damaged')
  const names = new TextDecoder()
  const out = new Map<string, ZipEntry>()
  let at = start
  for (let i = 0; i < count; i++) {
    if (at + 46 > end || u32(b, at) !== 0x02014b50) throw new ZipError('damaged')
    const nameLen = u16(b, at + 28)
    const next = at + 46 + nameLen + u16(b, at + 30) + u16(b, at + 32)
    if (next > end) throw new ZipError('damaged')
    const e: ZipEntry = {
      name: names.decode(b.subarray(at + 46, at + 46 + nameLen)),
      flags: u16(b, at + 8), method: u16(b, at + 10),
      csize: u32(b, at + 20), usize: u32(b, at + 24), offset: u32(b, at + 42),
    }
    if (e.csize === 0xffffffff || e.usize === 0xffffffff || e.offset === 0xffffffff) throw new ZipError('too-big')
    const key = e.name.toLowerCase()
    if (!out.has(key)) out.set(key, e)
    at = next
  }
  return out
}

/**
 * One entry's bytes. Refused when it is encrypted, compressed some other way,
 * larger than `cap`, or claims or gives more than deflate can make of its
 * size; every byte inflated is charged to `budget` as it comes out.
 */
export async function zipRead(b: Uint8Array, e: ZipEntry, budget: ZipBudget, cap: number): Promise<Uint8Array> {
  if (e.flags & 1) throw new ZipError('encrypted')
  if (e.method !== 0 && e.method !== 8) throw new ZipError('damaged')
  if (e.usize > cap) throw new ZipError('too-big')
  if (e.method === 8 && e.usize > e.csize * MAX_RATIO + 1024) throw new ZipError('too-big')
  const at = e.offset
  if (at + 30 > b.length || u32(b, at) !== 0x04034b50) throw new ZipError('damaged')
  const from = at + 30 + u16(b, at + 26) + u16(b, at + 28)
  const to = from + e.csize
  if (to > b.length) throw new ZipError('damaged')
  const data = b.subarray(from, to)
  if (e.method === 0) {
    if (e.csize !== e.usize) throw new ZipError('damaged')
    budget.take(e.usize)
    return data.slice()
  }
  let fed = 0
  const source = new ReadableStream<Uint8Array>({
    pull(c) {
      if (fed >= data.length) { c.close(); return }
      c.enqueue(data.slice(fed, fed + ZIP_STEP))
      fed += ZIP_STEP
    },
  }, { highWaterMark: 0 })
  const reader = source.pipeThrough(new DecompressionStream('deflate-raw') as ReadableWritablePair<Uint8Array, Uint8Array>).getReader()
  const parts: Uint8Array[] = []
  let got = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      got += value.length
      // more than it said it was: the directory lied, and nothing past it is read
      if (got > e.usize) throw new ZipError('too-big')
      budget.take(value.length)
      parts.push(value)
    }
  } catch (err) {
    void reader.cancel().catch(() => {})
    throw err instanceof ZipError ? err : new ZipError('damaged')
  }
  if (got !== e.usize) throw new ZipError('damaged')
  const out = new Uint8Array(got)
  let o = 0
  for (const p of parts) { out.set(p, o); o += p.length }
  return out
}
