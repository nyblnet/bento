#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Whole-archive limits on readZip: total output, entry count, overlapping data.
//
//   node scripts/test-zip-limits.ts
//
// WHAT THIS PROVES. readZip (kernel/src/convert/zip.ts) capped each ENTRY but
// nothing capped the ARCHIVE. Many central-directory records can point at one
// local header, so one small deflate stream is inflated once per record: each
// stays under every per-entry cap, and a few-KB .xlsx/.docx/.pptx declares and
// inflates to gigabytes. This rig builds those archives byte by byte and holds:
//   - entries whose data spans overlap are refused before anything inflates;
//   - the summed DECLARED output is capped before anything inflates;
//   - the entry count is capped before the central directory is walked;
//   - want/onSkip read only what is asked for, and skipped entries cost nothing;
//   - safeEntryPath refuses the names that escape a folder.
// Positive controls: a real .docx and .xlsx from this repo's own writers still
// read, an archive just under a cap reads and one just over is refused, a
// streaming producer's data descriptors are not mistaken for overlap, and the
// existing per-entry bomb refusal still fires.
//
// Every hostile archive here is sized so that the reader as it was BEFORE this
// change survives it (the red-on-base run executes these rows against it): the
// rows assert the refusal, not that the old reader died.

import * as Z from '../kernel/src/convert/zip.ts'
import { deflateRawSync } from 'node:zlib'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const { readZip, writeZip, crc32, ZipError } = Z
// new in this change: read through the namespace, so on the old reader these
// rows fail one by one instead of the whole rig failing to load
const ZipLimitError = (Z as Record<string, unknown>).ZipLimitError as (new (...a: never[]) => Error) | undefined
const safeEntryPath = (Z as Record<string, unknown>).safeEntryPath as ((n: string) => string | null) | undefined

let failures = 0
let checks = 0
function ok(cond: unknown, msg: string) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) }
  else console.log(`  ok    ${msg}`)
}
async function refused(what: string, limit: string, fn: () => Promise<unknown>) {
  checks++
  try {
    await fn()
    failures++
    console.log(`  FAIL  ${what} — it was READ, not refused`)
  } catch (e) {
    const good = !!ZipLimitError && e instanceof ZipLimitError && (e as unknown as { limit: string }).limit === limit &&
      e instanceof ZipError
    if (good) console.log(`  ok    ${what}`)
    else { failures++; console.log(`  FAIL  ${what} — threw ${(e as Error)?.name}: ${(e as Error)?.message}`) }
  }
}

const enc = new TextEncoder()
const MB = 1024 * 1024

// ---------------------------------------------------------------------------
// a byte-level archive builder: local records and central records are separate
// lists, so a central record can point anywhere
// ---------------------------------------------------------------------------
interface Local { name: string; method: number; crc: number; csize: number; usize: number; data: Uint8Array }
interface Central { name: string; method: number; crc: number; csize: number; usize: number; at: number /* local index */ }

function craft(locals: Local[], centrals: Central[], countOverride?: number): Uint8Array {
  const chunks: Uint8Array[] = []
  const offsets: number[] = []
  let off = 0
  for (const l of locals) {
    const name = enc.encode(l.name)
    const h = new Uint8Array(30 + name.length)
    const v = new DataView(h.buffer)
    v.setUint32(0, 0x04034b50, true); v.setUint16(4, 20, true); v.setUint16(6, 0x800, true)
    v.setUint16(8, l.method, true); v.setUint32(14, l.crc, true)
    v.setUint32(18, l.csize, true); v.setUint32(22, l.usize, true); v.setUint16(26, name.length, true)
    h.set(name, 30)
    offsets.push(off)
    chunks.push(h, l.data)
    off += h.length + l.data.length
  }
  const cdStart = off
  let cdSize = 0
  for (const c of centrals) {
    const name = enc.encode(c.name)
    const h = new Uint8Array(46 + name.length)
    const v = new DataView(h.buffer)
    v.setUint32(0, 0x02014b50, true); v.setUint16(4, 20, true); v.setUint16(6, 20, true); v.setUint16(8, 0x800, true)
    v.setUint16(10, c.method, true); v.setUint32(16, c.crc, true)
    v.setUint32(20, c.csize, true); v.setUint32(24, c.usize, true); v.setUint16(28, name.length, true)
    v.setUint32(42, offsets[c.at], true)
    h.set(name, 46)
    chunks.push(h)
    cdSize += h.length
  }
  const e = new Uint8Array(22)
  const ev = new DataView(e.buffer)
  const n = countOverride ?? centrals.length
  ev.setUint32(0, 0x06054b50, true); ev.setUint16(8, n, true); ev.setUint16(10, n, true)
  ev.setUint32(12, cdSize, true); ev.setUint32(16, cdStart, true)
  chunks.push(e)
  return Z.concat(chunks)
}
const deflated = (name: string, plain: Uint8Array): Local => {
  const d = new Uint8Array(deflateRawSync(plain, { level: 9 }))
  return { name, method: 8, crc: crc32(plain), csize: d.length, usize: plain.length, data: d }
}
const central = (l: Local, at: number, name = l.name): Central =>
  ({ name, method: l.method, crc: l.crc, csize: l.csize, usize: l.usize, at })

console.log('\n=== overlapping entries: one deflate stream, many central records ===')
{
  // 8 MiB of zeros deflates to ~8 KB. Forty central records point at it.
  const one = deflated('xl/sheet.xml', new Uint8Array(8 * MB))
  const shared = craft([one], Array.from({ length: 40 }, (_, i) => central(one, 0, `xl/sheet${i}.xml`)))
  ok(shared.length < 64 * 1024, `the archive is small (${shared.length} bytes) and declares ${40 * 8} MiB`)
  await refused('forty records sharing one stream are refused', 'total', () => readZip(shared))
  // under every total: four records, 32 MiB declared, so only the overlap check can refuse it
  const four = craft([one], Array.from({ length: 4 }, (_, i) => central(one, 0, `xl/part${i}.xml`)))
  await refused('four records sharing one stream are refused for the overlap itself', 'overlap', () => readZip(four))
  // a record pointing INTO another entry's data, not at its header
  const a = deflated('a.xml', enc.encode('<a>' + 'x'.repeat(5000) + '</a>'))
  const b = deflated('b.xml', enc.encode('<b>' + 'y'.repeat(5000) + '</b>'))
  const inside = craft([a, b], [central(a, 0), central(b, 1), { ...central(a, 0), name: 'c.xml' }])
  await refused('a second record for an existing entry is refused', 'overlap', () => readZip(inside))
}

console.log('\n=== the summed declared size is capped before anything inflates ===')
{
  // three honest-looking entries, each declaring 120 MiB (under the per-entry
  // cap), together 360 MiB: refused from the directory alone
  const ls = [0, 1, 2].map((i) => deflated(`p${i}.xml`, enc.encode(`<p${i}/>`)))
  const big = craft(ls, ls.map((l, i) => ({ ...central(l, i), usize: 120 * MB })))
  await refused('a directory declaring 360 MiB in total is refused', 'total', () => readZip(big))
  // with a caller's own lower cap
  const parts = [0, 1, 2, 3].map((i) => deflated(`q${i}.bin`, new Uint8Array(1 * MB).fill(i + 1)))
  const four = craft(parts, parts.map((l, i) => central(l, i)))
  await refused('4 MiB of real content is refused under a 3 MiB maxTotalBytes', 'total', () => readZip(four, { maxTotalBytes: 3 * MB }))
  const got = await readZip(four, { maxTotalBytes: 4 * MB })
  ok(got.size === 4 && [...got.values()].every((d) => d.length === MB), 'positive control: the same archive reads at exactly its total')
}

console.log('\n=== a header that lies about its size ===')
{
  // declared 1 KiB, inflates to 4 MiB: the per-entry cap (the declared size)
  // stops it mid-stream; this held before the change and must still hold
  const l = deflated('word/document.xml', new Uint8Array(4 * MB))
  const lying = craft([l], [{ ...central(l, 0), usize: 1024 }])
  checks++
  try { await readZip(lying); failures++; console.log('  FAIL  a lying header was read') }
  catch (e) {
    if (e instanceof ZipError && /decompression bomb/i.test((e as Error).message)) console.log('  ok    a header declaring 1 KiB that inflates to 4 MiB is refused mid-stream')
    else { failures++; console.log(`  FAIL  a lying header threw the wrong thing: ${(e as Error).message}`) }
  }
}

console.log('\n=== damage is a ZipError, never a bare RangeError ===')
{
  // a central record whose ZIP64 extra field runs off the end of the file
  const l = deflated('x.xml', enc.encode('<x/>'))
  const arc = craft([l], [{ ...central(l, 0), usize: 0xffffffff }])
  const v = new DataView(arc.buffer, arc.byteOffset)
  const cd = v.getUint32(arc.length - 22 + 16, true)
  v.setUint16(cd + 30, 0xfff0, true) // extra length far past the end
  checks++
  try { await readZip(arc); failures++; console.log('  FAIL  an extra field past the end was read') }
  catch (e) {
    if (e instanceof ZipError) console.log(`  ok    an extra field past the end is a ZipError (${(e as Error).message.slice(0, 60)})`)
    else { failures++; console.log(`  FAIL  an extra field past the end threw ${(e as Error)?.name}, not a ZipError`) }
  }
}

console.log('\n=== a raised per-entry ceiling raises the default total ===')
{
  // declared 300 MiB in one entry, with maxEntryBytes raised to 512 MiB: the
  // total must not silently stay at 256 MiB. Refused only for the size lie,
  // after the directory checks pass (the stream is tiny).
  const l = deflated('big.bin', enc.encode('tiny'))
  const arc = craft([l], [{ ...central(l, 0), usize: 300 * MB }])
  checks++
  try { await readZip(arc, { maxEntryBytes: 512 * MB }); failures++; console.log('  FAIL  a 300 MiB lie was read') }
  catch (e) {
    const limit = (e as { limit?: string }).limit
    if (e instanceof ZipError && limit === undefined) console.log('  ok    a caller allowing 512 MiB per entry is not held to the 256 MiB default total')
    else { failures++; console.log(`  FAIL  threw ${(e as Error)?.name} (${limit ?? ''}): ${(e as Error)?.message}`) }
  }
}

console.log('\n=== the entry count ===')
{
  const tiny = [0, 1, 2, 3, 4, 5].map((i) => deflated(`t${i}`, enc.encode(`t${i}`)))
  const six = craft(tiny, tiny.map((l, i) => central(l, i)))
  await refused('six entries under a maxEntries of 5 are refused', 'entries', () => readZip(six, { maxEntries: 5 }))
  ok((await readZip(six, { maxEntries: 6 })).size === 6, 'positive control: six entries read under a maxEntries of 6')
  // a ZIP64 end record declaring ten million entries and no directory at all:
  // refused from the count, before a single record is parsed
  const e64 = new Uint8Array(56 + 20 + 22)
  const v = new DataView(e64.buffer)
  v.setUint32(0, 0x06064b50, true); v.setUint32(4, 44, true)
  v.setUint32(32, 10_000_000, true); v.setUint32(48, 0, true)
  v.setUint32(56, 0x07064b50, true); v.setUint32(56 + 8, 0, true)
  v.setUint32(76, 0x06054b50, true); v.setUint16(76 + 8, 0xffff, true); v.setUint16(76 + 10, 0xffff, true)
  v.setUint32(76 + 16, 0xffffffff, true)
  await refused('a ZIP64 directory declaring ten million entries is refused by default', 'entries', () => readZip(e64))
}

console.log('\n=== want / onSkip ===')
{
  const keep = deflated('xl/workbook.xml', enc.encode('<workbook/>'))
  // an unwanted entry that declares far past the total: never inflated, never counted
  const media = deflated('xl/media/big.bin', new Uint8Array(1 * MB))
  const arc = craft([keep, media], [central(keep, 0), { ...central(media, 1), usize: 400 * MB }])
  const skipped: Array<[string, string]> = []
  let got: Map<string, Uint8Array> | null = null
  let threw = ''
  try {
    got = await readZip(arc, { want: (n: string) => !n.startsWith('xl/media/'), onSkip: (n: string, r: string) => skipped.push([n, r]) } as never)
  } catch (e) { threw = (e as Error).message }
  ok(got && got.size === 1 && got.has('xl/workbook.xml'), `only the wanted entry is read (${got ? [...got.keys()].join(', ') : 'threw: ' + threw})`)
  ok(skipped.length === 1 && skipped[0][0] === 'xl/media/big.bin' && skipped[0][1] === 'unwanted',
    `onSkip is told about the declined entry (${JSON.stringify(skipped)})`)
  // overlap is structural: checked even across unwanted entries
  const one = deflated('a.bin', new Uint8Array(MB))
  const twin = craft([one], [central(one, 0), central(one, 0, 'b.bin')])
  await refused('an unwanted entry that overlaps a wanted one is still refused', 'overlap',
    () => readZip(twin, { want: (n: string) => n === 'a.bin' } as never))
}

console.log('\n=== safeEntryPath ===')
{
  const f = safeEntryPath ?? (() => { throw new Error('safeEntryPath is not exported') })
  const bad = ['', '/etc/passwd', '//host/share/x', 'C:/Windows/x', 'c:x', '../x', 'a/../../x', 'a/..', 'a\\..\\x',
    'xl\\media\\a.png', 'a\0b', 'a\nb', '/', '//', './', 'a/\x7f',
    // C1 controls and bidi overrides; Windows strips a trailing dot or space,
    // so '.. ' resolves to '..'; a colon is a drive or an NTFS stream
    'a/\u0085/b', 'evil\u202egnp.exe', 'a/.. /x', 'a/... /b', 'a/b./c', 'a.txt:ads', 'a/C:/x']
  for (const n of bad) {
    let r: string | null | undefined
    try { r = f(n) } catch (e) { r = undefined; void e }
    ok(r === null, `refused: ${JSON.stringify(n)} (${r === undefined ? 'missing or threw' : JSON.stringify(r)})`)
  }
  const good: Array<[string, string]> = [['xl/media/a.png', 'xl/media/a.png'], ['word//media/./b.jpg', 'word/media/b.jpg'],
    ['[Content_Types].xml', '[Content_Types].xml'], ['xl/', 'xl/'], ['xl/media/', 'xl/media/'], ['a..b/c', 'a..b/c'], ['__proto__', '__proto__']]
  for (const [n, want] of good) {
    let r: string | null | undefined
    try { r = f(n) } catch { r = undefined }
    ok(r === want, `kept: ${JSON.stringify(n)} → ${JSON.stringify(want)} (${JSON.stringify(r)})`)
  }
}

console.log('\n=== positive controls: real packages and honest layouts ===')
{
  // our own .docx writer
  const { typeToDocx } = await import('../convert/src/export-docx.ts')
  const doc = {
    format: 'bento/type', version: 1, docId: 'doc-1', title: 'Limits',
    page: { width: 816, height: 1056, marginX: 104, marginTop: 104, marginBottom: 104 },
    footnotes: {}, revisions: [], signatures: {}, body: [{ id: 'b1', kind: 'p', text: 'A paragraph that must survive.' }],
  }
  const docx = await typeToDocx(JSON.stringify(doc), { at: new Date(2026, 0, 1) })
  const dparts = await readZip(docx.bytes)
  ok(dparts.has('word/document.xml') && new TextDecoder().decode(dparts.get('word/document.xml')!).includes('must survive'),
    `a .docx from convert's writer still reads (${dparts.size} parts)`)

  // dash's .xlsx export, imported back through dash's importer (readZip inside)
  const { exportXlsx, importXlsx } = await import('../dash/src/xlsx.ts')
  const dash = {
    format: 'bento/dash', version: 1, policy: 'bento-dash-1', docId: 'zip-limits', title: 'Limits',
    sheets: [{
      id: 'sheet-1', name: 'Numbers', kind: 'table', rids: [[1, 3]],
      columns: [{ id: 'name', name: 'Name', type: 'text' }, { id: 'n', name: 'N', type: 'number' }],
      data: { name: { enc: 'raw', v: ['a', 'b', 'c'] }, n: { enc: 'raw', v: [1, 2, 3] } },
      steps: [],
    }],
  }
  const x = await exportXlsx(dash as never, {})
  const back = await importXlsx(x.bytes, { source: 'limits.xlsx', idPrefix: 'sh' })
  const sheets = (back as unknown as { doc?: { sheets?: unknown[] }; sheets?: unknown[] })
  const n = sheets.doc?.sheets?.length ?? sheets.sheets?.length ?? 0
  ok(n >= 1, `an .xlsx from dash's exporter still imports through dash's importer (${n} sheet(s))`)

  // The DEFAULT total, at its boundary, from the directory alone (inflating
  // 256 MiB here would make this rig too slow for the quick check): exactly
  // MAX_TOTAL_BYTES declared passes the limit and is refused only later, for
  // the size lie; one byte more is refused by the limit.
  const MAXT = (Z as Record<string, unknown>).MAX_TOTAL_BYTES as number | undefined
  ok(MAXT === 256 * MB, `the default total is 256 MiB (${MAXT})`)
  const pair = [0, 1].map((i) => deflated(`d${i}.bin`, enc.encode(`d${i}`)))
  const exact = craft(pair, [{ ...central(pair[0], 0), usize: 128 * MB }, { ...central(pair[1], 1), usize: 128 * MB }])
  checks++
  try { await readZip(exact); failures++; console.log('  FAIL  a 256 MiB size lie was read') }
  catch (e) {
    if (e instanceof ZipError && (e as { limit?: string }).limit === undefined && /truncated or damaged/.test((e as Error).message))
      console.log('  ok    exactly 256 MiB declared passes the default total (refused later only for the size lie)')
    else { failures++; console.log(`  FAIL  exactly 256 MiB declared: ${(e as Error)?.name} ${(e as Error)?.message}`) }
  }
  const over = craft(pair, [{ ...central(pair[0], 0), usize: 128 * MB }, { ...central(pair[1], 1), usize: 128 * MB + 1 }])
  await refused('256 MiB + 1 byte declared is refused by the default total', 'total', () => readZip(over))

  // large but legal, just under a cap, with real content that really inflates
  const near = Array.from({ length: 4 }, (_, i) => deflated(`n${i}.bin`, new Uint8Array(4 * MB - (i === 3 ? 1 : 0)).fill(i + 7)))
  const nearArc = craft(near, near.map((l, i) => central(l, i)))
  const nearParts = await readZip(nearArc, { maxTotalBytes: 16 * MB })
  ok(nearParts.size === 4 && [...nearParts.values()].reduce((s, d) => s + d.length, 0) === 16 * MB - 1,
    'positive control: 16 MiB − 1 byte of real content reads under a 16 MiB total')

  // a streaming producer: general-purpose bit 3 and data descriptors after each
  // entry's data. The descriptor sits between one entry's data and the next
  // header, so honest entries never overlap.
  let py = true
  try { execFileSync('python3', ['-c', 'import zipfile'], { stdio: 'ignore' }) } catch { py = false }
  if (py) {
    const dir = mkdtempSync(join(tmpdir(), 'zip-limits-'))
    const out = join(dir, 'stream.zip')
    execFileSync('python3', ['-c', `
import zipfile, sys
class W:
    def __init__(s, f): s.f = f; s.n = 0
    def write(s, b): s.f.write(b); s.n += len(b); return len(b)
    def tell(s): return s.n
    def flush(s): s.f.flush()
with open(sys.argv[1], 'wb') as raw:
    with zipfile.ZipFile(W(raw), 'w', zipfile.ZIP_DEFLATED) as z:
        for i in range(3):
            with z.open('part%d.xml' % i, 'w') as f: f.write(b'<x>' + b'y' * 20000 + b'</x>')
`, out])
    const sb = new Uint8Array(readFileSync(out))
    const flags = new DataView(sb.buffer, sb.byteOffset).getUint16(6, true)
    ok((flags & 8) !== 0, 'the streaming fixture really sets bit 3 (data descriptors)')
    const sp = await readZip(sb)
    ok(sp.size === 3 && [...sp.values()].every((d) => d.length === 20007), 'an archive with data descriptors reads: they are not overlap')
    rmSync(dir, { recursive: true, force: true })
  } else console.log('  SKIP  python3 is not on this machine — the data-descriptor fixture needs it')

  // writeZip's own output, many small parts
  const many = await writeZip(Array.from({ length: 300 }, (_, i) => ({ name: `p/${i}.xml`, data: enc.encode(`<p n="${i}"/>`) })))
  ok((await readZip(many)).size === 300, "positive control: writeZip's 300-part archive reads")
}

console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
