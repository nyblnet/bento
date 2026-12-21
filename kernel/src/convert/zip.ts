// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// A minimal ZIP reader and writer — the container .xlsx, .pptx and .docx
// are all made of. Lifted verbatim from dash/src/zip.ts (which now re-exports
// it) when the convert engine became its second consumer.
//
// WHY THIS EXISTS RATHER THAN A DEPENDENCY. The shell ships as one
// self-contained HTML file and the whole app is ~98 KB compressed. JSZip is
// ~100 KB and SheetJS is larger than the entire product, so either one doubles
// the file every user downloads in order to open a format most of them will
// never touch. What .xlsx actually needs from ZIP is a fraction of the spec: a
// few dozen small parts, DEFLATE or stored, no encryption, no spanning, no
// streaming producer. That fraction is this file, and the browser already
// carries the expensive half — `DecompressionStream`/`CompressionStream`
// ('deflate-raw') are the same primitives the compressed-shell loader boots on,
// so the baseline is established and costs us nothing.
//
// THE READER TRUSTS THE CENTRAL DIRECTORY, NOT THE LOCAL HEADERS, and that is
// the single decision that makes a hand-written reader survive real files.
// A writer that does not know a part's size in advance (every streaming
// producer — which is most server-side xlsx generators) sets general-purpose
// bit 3, writes zeroes for crc/sizes in the local header, and appends a data
// DESCRIPTOR after the compressed bytes. Reading sizes from the local header
// then yields zero, and the naive fix — scanning forward for the next signature
// — collides with compressed data that happens to contain those four bytes.
// The central directory always has the true sizes. The local header is read for
// exactly one thing: its name and extra-field lengths, which give the offset
// where the data begins, and which may legitimately DIFFER from the central
// copy's (Excel itself writes a Zip64 extra field in one and not the other).
//
// WHAT IS DELIBERATELY NOT HERE: encryption (an encrypted xlsx must be refused,
// loudly, not half-read), multi-disk archives (a floppy-era feature), ZIP64
// WRITING (we would have to be emitting >4 GB from a browser tab, which the
// document budget rules out long before), and CP437 filename decoding — every
// part name inside an OPC package is ASCII by specification, so UTF-8 decodes
// it correctly whether or not the flag bit is set.

/** Thrown for a container that is not a ZIP, or is one we refuse to guess at. */
export class ZipError extends Error {
  constructor(message: string) { super(message); this.name = 'ZipError' }
}

/** Thrown when a single entry's decompressed output passes its cap — a
 *  decompression bomb. A subclass so readZip can tell it apart from an ordinary
 *  inflate failure and give the user the right refusal. */
export class ZipBombError extends ZipError {
  constructor(message: string) { super(message); this.name = 'ZipBombError' }
}

/** The hard per-entry output ceiling, the backstop when a crafted archive
 *  DECLARES a huge uncompressed size (the declared size is otherwise the cap).
 *  DEFLATE expands up to ~1032:1, so a real on-disk few-MB entry can inflate to
 *  many GB; without a cap that lands as a tab-killing allocation before any size
 *  check runs. 256 MiB is far above any legitimate OPC part and well below the
 *  point a browser tab dies; an app with a stricter budget passes its own
 *  `maxEntryBytes` to readZip (convert's preflight sits below this). */
export const MAX_ENTRY_BYTES = 256 * 1024 * 1024

/** The default ceiling on the SUM of every entry's output. The per-entry cap
 *  alone does not bound an archive: many entries can each stay under it, and
 *  entries whose data spans overlap can share one compressed stream, so a
 *  few-MB file declares and inflates to gigabytes. 256 MiB is far above any
 *  real OPC package a browser tab can use and below where the tab dies. */
export const MAX_TOTAL_BYTES = 256 * 1024 * 1024

/** The default ceiling on the number of entries. Real packages have dozens to a
 *  few thousand parts; each entry costs a central-directory parse and a Map
 *  slot, so an archive of millions of empty entries is a CPU and memory attack
 *  even with no data at all. Above 65,535 on purpose: the reader honours the
 *  ZIP64 entry count, which Excel writes past that many parts, and
 *  scripts/test-dash-zip.ts reads a 70,001-entry archive to prove it. */
export const MAX_ENTRIES = 100_000

/** Thrown when an archive as a whole passes a limit: too many entries, too much
 *  total output, overlapping entry data, or (when asked for) a compression ratio
 *  no document part has. A ZipError subclass, so every existing `instanceof
 *  ZipError` refusal path already handles it. `limit` names which. */
export class ZipLimitError extends ZipError {
  readonly limit: 'entries' | 'total' | 'overlap' | 'ratio'
  constructor(limit: ZipLimitError['limit'], message: string) {
    super(message)
    this.name = 'ZipLimitError'
    this.limit = limit
  }
}

/**
 * An entry name as a safe relative path, or null if it is not one.
 *
 * readZip never touches a filesystem; this is for an importer that maps entry
 * names to paths or keys (media folders, an unpacked tree). Refused:
 * - an empty name, or an absolute one (`/x`, `//host`);
 * - a backslash anywhere (a Windows separator smuggled past a `/` split);
 * - a colon anywhere (a drive letter `C:`, or an NTFS stream `a.txt:ads`);
 * - C0 and C1 control characters, NUL included, and bidi overrides (a name
 *   that displays as something it is not);
 * - any `..` segment, and any segment ending in a dot or a space, which Windows
 *   strips, so `.. ` would resolve to `..`.
 * Empty and `.` segments are dropped (`xl//media/./a.png` → `xl/media/a.png`).
 * A trailing `/` is kept, so a directory entry never collapses onto a file of
 * the same name. A name that is only separators comes back null.
 */
export function safeEntryPath(name: string): string | null {
  if (typeof name !== 'string' || !name) return null
  if (/[\x00-\x1f\x7f-\x9f\\:\u200e\u200f\u202a-\u202e\u2066-\u2069]/.test(name)) return null
  if (name.startsWith('/')) return null
  const segs = name.split('/').filter((x) => x !== '' && x !== '.')
  if (!segs.length || segs.some((x) => x === '..' || /[. ]$/.test(x))) return null
  return segs.join('/') + (name.endsWith('/') ? '/' : '')
}

const SIG_LOCAL = 0x04034b50
const SIG_CD = 0x02014b50
const SIG_EOCD = 0x06054b50
const SIG_EOCD64 = 0x06064b50
const SIG_EOCD64_LOC = 0x07064b50

const enc = new TextEncoder()
const dec = new TextDecoder()

// --- CRC-32 -----------------------------------------------------------------
// Built once, on first use. A ZIP whose CRCs are wrong is a ZIP that `unzip -t`
// rejects and Excel calls corrupt, and there is no way to notice by eye — which
// is exactly why the reader verifies them too (see `readZip`).

let CRC_TABLE: Uint32Array | null = null

function crcTable(): Uint32Array {
  if (CRC_TABLE) return CRC_TABLE
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c >>> 0
  }
  CRC_TABLE = t
  return t
}

/** The ZIP/PNG CRC-32 of a byte range. Exported because the rig checks it
 *  against a known vector — a self-consistent wrong CRC would be invisible. */
export function crc32(b: Uint8Array): number {
  const t = crcTable()
  let c = 0xffffffff
  for (let i = 0; i < b.length; i++) c = t[(c ^ b[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

// --- DEFLATE, through the platform -------------------------------------------

const hasCompression = (): boolean => typeof CompressionStream !== 'undefined'

async function through(
  b: Uint8Array,
  s: ReadableWritablePair<Uint8Array, Uint8Array>,
  cap = Infinity,
): Promise<Uint8Array> {
  // A Blob is the shortest route from bytes to a ReadableStream that works
  // identically in a browser and in node's rigs.
  const out = new Blob([b as BlobPart]).stream()
    .pipeThrough(s as ReadableWritablePair<BufferSource, BufferSource>) as unknown as ReadableStream<Uint8Array>
  // Uncapped (the write side): `Response.arrayBuffer` is the shortest route back
  // and this path is unchanged.
  if (cap === Infinity) return new Uint8Array(await new Response(out as BodyInit).arrayBuffer())
  // Capped (inflate): read incrementally and ABORT the moment cumulative output
  // passes the cap, so a decompression bomb never gets its full output allocated
  // — the guard that used to run only AFTER the whole stream was in memory.
  const reader = out.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    if (!value) continue
    total += value.length
    if (total > cap) {
      await reader.cancel().catch(() => {})
      throw new ZipBombError(`decompressed output exceeded its ${cap}-byte cap`)
    }
    chunks.push(value)
  }
  return concat(chunks)
}

const inflateRaw = (b: Uint8Array, cap = Infinity): Promise<Uint8Array> =>
  through(b, new DecompressionStream('deflate-raw') as unknown as ReadableWritablePair<Uint8Array, Uint8Array>, cap)

const deflateRaw = (b: Uint8Array): Promise<Uint8Array> =>
  through(b, new CompressionStream('deflate-raw') as unknown as ReadableWritablePair<Uint8Array, Uint8Array>)

// --- Reading -----------------------------------------------------------------

export interface ZipEntry {
  name: string
  data: Uint8Array
}

/**
 * Every part of a ZIP archive, by name.
 *
 * A Map rather than an object because part names are attacker-adjacent data:
 * `__proto__` is a perfectly legal ZIP entry name, and an object keyed by it is
 * a prototype-pollution hole in a file format people will open from email.
 */
export type ZipParts = Map<string, Uint8Array>

const u16 = (v: DataView, at: number): number => v.getUint16(at, true)
const u32 = (v: DataView, at: number): number => v.getUint32(at, true)
/** 64-bit little-endian as a JS number. Exact below 2^53, which every real
 *  archive is; beyond it we would already have failed on allocation. */
const u64 = (v: DataView, at: number): number =>
  v.getUint32(at, true) + v.getUint32(at + 4, true) * 0x100000000

/** Locate the end-of-central-directory record, searching back over the
 *  (almost always empty) archive comment. */
function findEocd(v: DataView, len: number): number {
  const min = Math.max(0, len - 22 - 0xffff)
  for (let i = len - 22; i >= min; i--) if (u32(v, i) === SIG_EOCD) return i
  throw new ZipError('this file does not end in a ZIP central directory — it is not an .xlsx')
}

/** Options for readZip. Every limit has a safe default, so a caller that
 *  passes nothing is protected. */
export interface ReadZipOpts {
  /** per-entry output ceiling (default MAX_ENTRY_BYTES) */
  maxEntryBytes?: number
  /** ceiling on the summed output of every entry read (default MAX_TOTAL_BYTES,
   *  or maxEntryBytes if that is larger) */
  maxTotalBytes?: number
  /** ceiling on the number of entries in the archive (default MAX_ENTRIES) */
  maxEntries?: number
  /** refuse an entry over `ratioFloor` bytes whose declared size exceeds this
   *  multiple of its compressed size. Off unless given: deflate on repetitive
   *  XML legitimately runs high, so only an app that knows its parts sets it. */
  maxRatio?: number
  /** the size below which `maxRatio` is not judged (default 1 MiB) */
  ratioFloor?: number
  /** read only the entries this returns true for; the rest are never inflated
   *  and do not count toward `maxTotalBytes`. Every entry is still parsed and
   *  checked for overlap, which is structural. */
  want?: (name: string) => boolean
  /** told about each entry `want` declined */
  onSkip?: (name: string, reason: 'unwanted') => void
}

interface CdEntry {
  name: string
  method: number
  crc: number
  csize: number
  usize: number
  /** where the entry's local header starts, and where its data starts/ends */
  local: number
  dataAt: number
  wanted: boolean
}

/** Phase 1 of readZip: every central record, checked, nothing inflated. A
 *  record or extra field that points outside the file is damage, and is
 *  reported as such rather than as a bare RangeError from a DataView read. */
function parseDirectory(
  bytes: Uint8Array, v: DataView, count: number, cdOffset: number, opts: ReadZipOpts, maxTotal: number,
): CdEntry[] {
  try {
    return walkDirectory(bytes, v, count, cdOffset, opts, maxTotal)
  } catch (e) {
    if (e instanceof RangeError) throw new ZipError('the ZIP central directory points outside the file — it is damaged')
    throw e
  }
}

function walkDirectory(
  bytes: Uint8Array, v: DataView, count: number, cdOffset: number, opts: ReadZipOpts, maxTotal: number,
): CdEntry[] {
  const ratioFloor = opts.ratioFloor ?? 1024 * 1024
  const entries: CdEntry[] = []
  let declared = 0
  let p = cdOffset
  for (let i = 0; i < count; i++) {
    if (p + 46 > bytes.length || u32(v, p) !== SIG_CD) throw new ZipError('the ZIP central directory is damaged')
    const flags = u16(v, p + 8)
    const method = u16(v, p + 10)
    const crc = u32(v, p + 16)
    let csize = u32(v, p + 20)
    let usize = u32(v, p + 24)
    const nameLen = u16(v, p + 28)
    const extraLen = u16(v, p + 30)
    const commentLen = u16(v, p + 32)
    let local = u32(v, p + 42)
    const name = dec.decode(bytes.subarray(p + 46, p + 46 + nameLen))

    // Bit 0 is the 1989 password scheme; bit 6 is AES. Either way the bytes are
    // not the bytes, and half-reading them would produce garbage that looks
    // like a parse failure rather than a locked file.
    if (flags & 1) throw new ZipError(`"${name}" is encrypted — dash cannot open a password-protected workbook`)

    // The ZIP64 extra field replaces exactly the fields that saturated, in a
    // fixed order, and ONLY those. Reading it positionally without checking
    // which ones saturated is the classic way to shift every value by 8 bytes.
    if (usize === 0xffffffff || csize === 0xffffffff || local === 0xffffffff) {
      let e = p + 46 + nameLen
      const end = e + extraLen
      while (e + 4 <= end) {
        const id = u16(v, e)
        const size = u16(v, e + 2)
        if (id === 0x0001) {
          let q = e + 4
          if (usize === 0xffffffff) { usize = u64(v, q); q += 8 }
          if (csize === 0xffffffff) { csize = u64(v, q); q += 8 }
          if (local === 0xffffffff) { local = u64(v, q) }
          break
        }
        e += 4 + size
      }
    }

    if (local + 30 > bytes.length || u32(v, local) !== SIG_LOCAL) throw new ZipError(`"${name}" does not start with a ZIP local header`)
    // The LOCAL header's own name/extra lengths, never the central copy's:
    // Excel writes a ZIP64 extra field into one and not the other, and using
    // the wrong pair starts the data a few bytes early. The symptom is an
    // inflate error on a file every other tool opens.
    const dataAt = local + 30 + u16(v, local + 26) + u16(v, local + 28)
    const wanted = opts.want ? opts.want(name) : true
    if (wanted) {
      declared += usize
      if (declared > maxTotal) {
        throw new ZipLimitError('total', `this archive declares more than ${maxTotal} bytes of content; the limit is ${maxTotal}`)
      }
      if (opts.maxRatio !== undefined && usize > ratioFloor && usize > opts.maxRatio * Math.max(csize, 1)) {
        throw new ZipLimitError('ratio', `"${name}" declares ${usize} bytes from ${csize} compressed, past the ${opts.maxRatio}:1 limit`)
      }
    }
    entries.push({ name, method, crc, csize, usize, local, dataAt, wanted })
    p += 46 + nameLen + extraLen + commentLen
  }
  return entries
}

/**
 * Read an archive into its parts.
 *
 * CRCs ARE VERIFIED. It costs one extra pass over data we have just inflated
 * anyway, and it converts the entire class of "the file was truncated by a mail
 * gateway / a partial download / a bad USB stick" from *silently short data*
 * into a refusal. Silently short data in a spreadsheet importer means a column
 * that stops early and a total that is wrong by exactly the missing rows, and
 * nothing on screen says so.
 *
 * NOTHING IS INFLATED UNTIL THE WHOLE CENTRAL DIRECTORY HAS PASSED. The entry
 * count, the summed DECLARED output of the wanted entries, and the layout (no
 * two entries' local data may overlap) are checked first, from structure alone.
 * Overlap is how a few-MB archive declares gigabytes honestly: many entries
 * pointing at one shared deflate stream, each one under every per-entry cap.
 * Then, while inflating, each entry is capped at the smallest of its declared
 * size, the per-entry ceiling and what is left of the total budget, so a header
 * that lies is stopped mid-stream rather than after the allocation.
 */
export async function readZip(bytes: Uint8Array, opts: ReadZipOpts = {}): Promise<ZipParts> {
  const ceiling = opts.maxEntryBytes ?? MAX_ENTRY_BYTES
  // A caller that raised the per-entry ceiling is not silently held to a lower total.
  const maxTotal = opts.maxTotalBytes ?? Math.max(MAX_TOTAL_BYTES, ceiling)
  const maxEntries = opts.maxEntries ?? MAX_ENTRIES
  if (bytes.length < 22) throw new ZipError('this file is too small to be a ZIP archive')
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const eocd = findEocd(v, bytes.length)

  let count = u16(v, eocd + 10)
  let cdOffset = u32(v, eocd + 16)

  // ZIP64 — reading only. Both markers must be honoured: an archive with more
  // than 65535 parts saturates the count, one over 4 GB saturates the offset,
  // and Excel writes ZIP64 for either. Missing this reads the central directory
  // from offset 0xFFFFFFFF, i.e. off the end, and the file "is not a ZIP".
  if (count === 0xffff || cdOffset === 0xffffffff) {
    const loc = eocd - 20
    if (loc < 0 || u32(v, loc) !== SIG_EOCD64_LOC) {
      throw new ZipError('this archive claims ZIP64 sizes but carries no ZIP64 locator')
    }
    const at = u64(v, loc + 8)
    if (at + 56 > bytes.length || u32(v, at) !== SIG_EOCD64) throw new ZipError('the ZIP64 central directory record is missing')
    count = u64(v, at + 32)
    cdOffset = u64(v, at + 48)
  }
  // Before the loop: a count of millions costs nothing to declare.
  if (count > maxEntries) {
    throw new ZipLimitError('entries', `this archive has ${count} entries; the limit is ${maxEntries}`)
  }

  // ---- phase 1: the central directory, structure only ----------------------
  const entries = parseDirectory(bytes, v, count, cdOffset, opts, maxTotal)

  // No two entries may share bytes. A real archive lays entries end to end
  // (a data descriptor, when present, follows the data and precedes the next
  // header, so it never makes honest entries overlap); the only reason two
  // central records point into one span is to inflate the same stream twice.
  const spans = entries.map((e) => [e.local, e.dataAt + e.csize, e.name] as const).sort((a, b) => a[0] - b[0])
  for (let i = 1; i < spans.length; i++) {
    if (spans[i][0] < spans[i - 1][1]) {
      throw new ZipLimitError('overlap', `"${spans[i][2]}" overlaps "${spans[i - 1][2]}" in the archive — refusing it as a possible decompression bomb`)
    }
  }

  // ---- phase 2: inflate the wanted entries ---------------------------------
  const parts: ZipParts = new Map()
  let total = 0
  for (const { name, method, crc, csize, usize, dataAt, wanted } of entries) {
    if (!wanted) { opts.onSkip?.(name, 'unwanted'); continue }
    const raw = bytes.subarray(dataAt, dataAt + csize)

    let data: Uint8Array
    if (method === 0) data = raw
    else if (method === 8) {
      // DecompressionStream rejects with a bare TypeError whose message is
      // often EMPTY, which is how a damaged file first showed up here: the
      // caller saw an unnamed exception from somewhere inside a stream and had
      // nothing to tell the user. Every failure this file can produce has to
      // arrive as a ZipError naming the part, or the refusal is not a refusal.
      // The cap is the DECLARED size (a legitimate entry inflates to exactly
      // that), floored by the hard ceiling for an archive that declares a huge
      // one, and by what is left of the total budget. A crafted archive that
      // UNDER-declares — the bomb — expands past its own declared usize and
      // trips the cap long before memory is gone.
      const left = maxTotal - total
      const cap = Math.min(usize, ceiling, left)
      try {
        data = await inflateRaw(raw, cap)
      } catch (e) {
        if (e instanceof ZipBombError) {
          if (cap === left && left < Math.min(usize, ceiling)) {
            throw new ZipLimitError('total', `"${name}" takes the archive past ${maxTotal} bytes of content — refusing it as a possible decompression bomb`)
          }
          throw new ZipError(`"${name}" expands past its ${cap}-byte cap — refusing it as a possible decompression bomb`)
        }
        throw new ZipError(`"${name}" could not be decompressed — the file is damaged or truncated`)
      }
    } else throw new ZipError(`"${name}" uses compression method ${method}, which dash does not implement`)

    if (data.length !== usize) {
      throw new ZipError(`"${name}" unpacked to ${data.length} bytes but the directory says ${usize} — the file is truncated or damaged`)
    }
    total += data.length
    if (total > maxTotal) {
      throw new ZipLimitError('total', `this archive's content passes ${maxTotal} bytes — refusing it as a possible decompression bomb`)
    }
    if (crc32(data) !== crc) {
      throw new ZipError(`"${name}" failed its checksum — the file is damaged, and reading it anyway would give you data that is wrong without looking wrong`)
    }
    parts.set(name, data)
  }
  return parts
}

// --- Writing ------------------------------------------------------------------

export interface WriteOpts {
  /** Timestamp stamped into every entry. Fixed by default, so two exports of
   *  one workbook are byte-identical and a diff means a real change. */
  at?: Date
  /** Skip DEFLATE. Only for the rig and for a browser without CompressionStream. */
  store?: boolean
}

/** DOS date/time. 1980-01-01 is the epoch of the field and the safe default —
 *  an all-zero date is out of range and makes some tools print a warning. */
function dosStamp(d: Date | undefined): { time: number; date: number } {
  if (!d) return { time: 0, date: 33 } // 1980-01-01 00:00
  const y = Math.max(1980, d.getFullYear())
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1),
    date: ((y - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  }
}

/**
 * Build a ZIP archive.
 *
 * Entries are written in the order given, which for OPC matters more than it
 * looks: `[Content_Types].xml` must be the FIRST part, because a consumer is
 * entitled to stream the package and it cannot type any part until it has read
 * it. Excel tolerates it elsewhere; other readers have not always.
 *
 * DEFLATE is skipped when it does not pay (tiny parts, and anything that grew),
 * and the whole archive falls back to STORED where `CompressionStream` is
 * missing. A stored ZIP is a completely valid ZIP — just bigger — so an old
 * browser exports a working file instead of an error.
 */
export async function writeZip(entries: ZipEntry[], opts: WriteOpts = {}): Promise<Uint8Array> {
  const { time, date } = dosStamp(opts.at)
  const store = opts.store || !hasCompression()
  const locals: Uint8Array[] = []
  const central: Uint8Array[] = []
  let offset = 0
  let cdSize = 0

  for (const e of entries) {
    const name = enc.encode(e.name)
    const usize = e.data.length
    const crc = crc32(e.data)
    let method = 0
    let body = e.data
    if (!store && usize > 64) {
      const z = await deflateRaw(e.data)
      // A part that got BIGGER (already-compressed media, tiny XML) is stored.
      if (z.length < usize) { method = 8; body = z }
    }

    const lh = new Uint8Array(30 + name.length)
    const lv = new DataView(lh.buffer)
    lv.setUint32(0, SIG_LOCAL, true)
    lv.setUint16(4, 20, true)      // version needed: 2.0 = DEFLATE
    lv.setUint16(6, 0x800, true)   // bit 11: the name is UTF-8
    lv.setUint16(8, method, true)
    lv.setUint16(10, time, true)
    lv.setUint16(12, date, true)
    lv.setUint32(14, crc, true)
    lv.setUint32(18, body.length, true)
    lv.setUint32(22, usize, true)
    lv.setUint16(26, name.length, true)
    lv.setUint16(28, 0, true)
    lh.set(name, 30)

    const ch = new Uint8Array(46 + name.length)
    const cv = new DataView(ch.buffer)
    cv.setUint32(0, SIG_CD, true)
    cv.setUint16(4, 20, true)      // version made by
    cv.setUint16(6, 20, true)
    cv.setUint16(8, 0x800, true)
    cv.setUint16(10, method, true)
    cv.setUint16(12, time, true)
    cv.setUint16(14, date, true)
    cv.setUint32(16, crc, true)
    cv.setUint32(20, body.length, true)
    cv.setUint32(24, usize, true)
    cv.setUint16(28, name.length, true)
    cv.setUint32(42, offset, true)
    ch.set(name, 46)

    locals.push(lh, body)
    central.push(ch)
    offset += lh.length + body.length
    cdSize += ch.length
  }

  const eocd = new Uint8Array(22)
  const ev = new DataView(eocd.buffer)
  ev.setUint32(0, SIG_EOCD, true)
  ev.setUint16(8, entries.length, true)
  ev.setUint16(10, entries.length, true)
  ev.setUint32(12, cdSize, true)
  ev.setUint32(16, offset, true)

  return concat([...locals, ...central, eocd])
}

export function concat(chunks: Uint8Array[]): Uint8Array {
  let n = 0
  for (const c of chunks) n += c.length
  const out = new Uint8Array(n)
  let at = 0
  for (const c of chunks) { out.set(c, at); at += c.length }
  return out
}

export const _internals = { findEocd, dosStamp, inflateRaw, deflateRaw }
