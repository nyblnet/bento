#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// How big, how slow: a year of mail in one bento/mail file.
//
//   node mail/scripts/measure-size.ts                     1k, 10k and 50k messages
//   node mail/scripts/measure-size.ts --sizes 1000,5000   other sizes
//   node mail/scripts/measure-size.ts --seed 7 --json out.json
//
// A MEASUREMENT, NOT A RIG. Nothing here asserts; it prints a table for
// docs/mail-large-mailboxes.md. It lives under mail/ (not scripts/test-*) so
// no CI step runs it: at 50k messages it takes minutes and several GB.
//
// It generates mailboxes from a stated distribution (GEN below), with real
// RFC 5322 sources (headers with Received chains and DKIM, quoted-printable
// HTML newsletters with an inline logo per sender, base64 attachments whose
// bytes are random, so they compress like the JPEGs, PDFs and zips they stand
// for), summarizes every message with the app's own mime.ts summarize(), and
// measures five ways to keep them:
//
//   today   the format as it is: `raw` in the #bento-doc JSON. Save is the
//           app's real outgoing('doc') + JSON.stringify + the kernel's `<`
//           escape + UTF-8; open is model.ts parseDoc on that text.
//   rawz    each message's raw deflated (CompressionStream 'deflate-raw')
//           and written as base86 text in a field `rawz`, still inside
//           #bento-doc. Also: what TODAY's parseDoc does with such a file.
//   whole   the whole of today's document text deflated as one body (what
//           a compressed envelope around #bento-doc would be).
//   blobs   rawz, but every base64 MIME part of 2 KB or more is cut out,
//           decoded to bytes, named by SHA-256 (so repeats are stored once)
//           and kept in its own data block, base86; the message keeps a
//           deflated skeleton plus the cuts. Open parses #bento-doc only.
//   shelves blobs, and the skeletons move too, into blocks of 500 messages;
//           #bento-doc keeps summaries, flags, labels and a pointer.
//
// Times are wall clock on this machine, one run, no warm-up beyond what is
// stated; memory is the heap + external growth after a forced GC. A cell
// that says "fails" was ATTEMPTED and failed; the error is printed.

import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { writeFileSync, openSync, writeSync, closeSync, unlinkSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseDoc, emptyDoc, type MailDoc, type StoredMessage } from '../src/model.ts'
import { outgoing } from '../src/outgoing.ts'
import { summarize } from '../src/mime.ts'
// @ts-expect-error: a build-time .mjs helper with no types
import { ALPHABET, decode as b86decode } from '../../scripts/lib/b86.mjs'

// ───────────────────────────────────────────── re-run with the flags we need
const gc = (globalThis as { gc?: () => void }).gc
if (!gc) {
  const r = spawnSync(process.execPath,
    ['--expose-gc', '--max-old-space-size=12288', fileURLToPath(import.meta.url), ...process.argv.slice(2)],
    { stdio: 'inherit' })
  process.exit(r.status ?? 1)
}
const GC = gc as () => void

const arg = (name: string, dflt: string): string => {
  const i = process.argv.indexOf(`--${name}`)
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : dflt
}
const SIZES = arg('sizes', '1000,10000,50000').split(',').map(Number).filter((n) => n > 0)
const SEED = Number(arg('seed', '1'))
const JSON_OUT = arg('json', '')
/** --browser: also open the blobs file (and today's, where it can be written) in headless Chromium. */
const BROWSER = process.argv.includes('--browser')
const BROWSER_MAX = Number(arg('browser-max', '1024')) * 1048576

// ─────────────────────────────────────────────────────────────── the mix
/**
 * THE DISTRIBUTION (stated, so the numbers can be argued with):
 *   - 58% person-to-person text/plain, body 0.4–6 KB of words;
 *   - 30% HTML newsletters and notifications from 40 senders: multipart/
 *     alternative, a text part of 1–5 KB and a quoted-printable HTML part
 *     made from the sender's own template (15–70 KB, tracking links with
 *     random tokens); half the senders add an inline logo (multipart/related,
 *     base64, 4–30 KB, the SAME bytes in every message from that sender);
 *   - 12% carry 1–3 attachments (base64): size log-normal, median 90 KB,
 *     sigma 1.2 (mean about 185 KB), clamped to 3 KB–12 MB; 20% of attachments repeat an earlier
 *     one exactly (a forward, a reply with the file, the copy in Sent).
 *     Bytes are random: the worst case for compression, and close to real
 *     JPEG, PDF and Office files, which are compressed already.
 *   - every message: 3–6 Received lines, a DKIM-Signature, Message-ID, and
 *     In-Reply-To/References on a third of them. Folders: archive 70%,
 *     inbox 15%, sent 12%, trash 3%.
 */
const GEN = {
  plain: 0.58, newsletter: 0.30, attach: 0.12,
  senders: 40, attMedian: 90_000, attSigma: 1.2, attMin: 3_000, attMax: 12_000_000, attRepeat: 0.2,
}

// mulberry32: deterministic, so a run can be repeated
let seed = SEED >>> 0
function rnd(): number {
  seed = (seed + 0x6D2B79F5) >>> 0
  let t = seed
  t = Math.imul(t ^ (t >>> 15), t | 1)
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}
const ri = (a: number, b: number) => a + Math.floor(rnd() * (b - a + 1))
const pick = <T>(xs: T[]): T => xs[Math.floor(rnd() * xs.length)]
function gauss(): number { return Math.sqrt(-2 * Math.log(rnd() || 1e-12)) * Math.cos(2 * Math.PI * rnd()) }

function randomBytes(n: number): Uint8Array {
  const out = new Uint8Array(n)
  const w = new Uint32Array(out.buffer, 0, n >>> 2)
  let x = (rnd() * 4294967296) >>> 0 || 1
  for (let i = 0; i < w.length; i++) { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; w[i] = x >>> 0 }
  for (let i = w.length * 4; i < n; i++) out[i] = (rnd() * 256) | 0
  return out
}
const hex = (n: number) => { let s = ''; for (let i = 0; i < n; i++) s += '0123456789abcdef'[(rnd() * 16) | 0]; return s }
const b64 = (n: number) => Buffer.from(randomBytes(n)).toString('base64')

const VOCAB = ('the of and to a in is it you that he was for on are with as I his they be at one have this from or had by ' +
  'word but what some we can out other were all there when up use your how said an each she which do their time if will way ' +
  'about many then them write would like so these her long make thing see him two has look more day could go come did number ' +
  'sound no most people my over know water than call first who may down side been now find meeting project budget review ' +
  'quarter draft schedule thanks please attached report invoice tomorrow monday friday team update deadline client proposal ' +
  'contract slides notes agenda follow question answer price order shipping delivery account password reset confirm event').split(' ')
function words(bytes: number): string {
  const out: string[] = []
  let n = 0, line = 0
  while (n < bytes) {
    let w = pick(VOCAB)
    if (rnd() < 0.08) w = w[0].toUpperCase() + w.slice(1)
    if (rnd() < 0.07) w += pick(['.', ',', '?'])
    out.push(w); n += w.length + 1; line += w.length + 1
    if (line > 68) { out.push('\r\n'); line = 0; if (rnd() < 0.15) out.push('\r\n') }
  }
  return out.join(' ').replace(/ \r\n /g, '\r\n')
}

function qp(s: string): string {
  // quoted-printable: = and non-ASCII escaped, soft breaks at 76
  const out: string[] = []
  let line = ''
  for (const ch of s) {
    const c = ch.charCodeAt(0)
    let tok = ch
    if (ch === '\n') { out.push(line); line = ''; continue }
    if (ch === '\r') continue
    if (ch === '=' || c > 126) tok = '=' + c.toString(16).toUpperCase().padStart(2, '0')
    if (line.length + tok.length > 75) { out.push(line + '='); line = '' }
    line += tok
  }
  out.push(line)
  return out.join('\r\n')
}
function b64lines(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64').replace(/.{76}/g, '$&\r\n').replace(/\r\n$/, '')
}

interface Sender { name: string; addr: string; domain: string; css: string; footer: string; logo: Uint8Array | null; blocks: number }
const PEOPLE = Array.from({ length: 120 }, (_, i) => ({ name: `Person ${i} ${pick(VOCAB)}`, addr: `p${i}.${pick(VOCAB)}@example${i % 9}.org` }))
const ME = { name: 'Me Myself', addr: 'me@example.net' }
const SENDERS: Sender[] = Array.from({ length: GEN.senders }, (_, i) => {
  const domain = `news${i}.example.com`
  const css = Array.from({ length: ri(10, 40) }, (_, k) => `.c${k}{font-family:Helvetica,Arial,sans-serif;color:#${hex(6)};padding:${ri(0, 24)}px ${ri(0, 24)}px;line-height:1.${ri(2, 6)}}`).join('\n')
  const footer = `<table width="100%" class="footer"><tr><td class="c1">You are receiving this because you subscribed at ${domain}. <a href="https://${domain}/prefs?u=ID">Preferences</a> | <a href="https://${domain}/unsub?u=ID">Unsubscribe</a><br>${words(400)}</td></tr></table>`
  return { name: `${pick(VOCAB)} Weekly ${i}`, addr: `news@${domain}`, domain, css, footer, logo: i % 2 === 0 ? randomBytes(ri(4_000, 30_000)) : null, blocks: ri(6, 22) }
})

function headers(from: { name: string; addr: string }, to: { name: string; addr: string }, subject: string, date: number, extra: string[]): string {
  const h: string[] = []
  for (let i = 0, n = ri(3, 6); i < n; i++) {
    h.push(`Received: from mx${ri(1, 99)}.relay${ri(1, 9)}.example.net (mx${ri(1, 99)}.relay.example.net [10.${ri(0, 255)}.${ri(0, 255)}.${ri(0, 255)}])\r\n\tby mail.example.net with ESMTPS id ${hex(16)}\r\n\tfor <${to.addr}>; ${new Date(date - i * 1000).toUTCString()}`)
  }
  h.push(`DKIM-Signature: v=1; a=rsa-sha256; c=relaxed/relaxed; d=${from.addr.split('@')[1]}; s=s${ri(1, 9)};\r\n\th=from:to:subject:date:message-id; bh=${b64(32)};\r\n\tb=${b64(256).replace(/.{70}/g, '$&\r\n\t ')}`)
  h.push(`From: "${from.name}" <${from.addr}>`, `To: "${to.name}" <${to.addr}>`, `Subject: ${subject}`,
    `Date: ${new Date(date).toUTCString().replace('GMT', '+0000')}`, `Message-ID: <${hex(24)}@${from.addr.split('@')[1]}>`, 'MIME-Version: 1.0', ...extra)
  return h.join('\r\n')
}

interface Att { name: string; type: string; bytes: Uint8Array }
const attPool: Att[] = []
function attachment(): Att {
  if (attPool.length && rnd() < GEN.attRepeat) return pick(attPool)
  const size = Math.round(Math.min(GEN.attMax, Math.max(GEN.attMin, GEN.attMedian * Math.exp(GEN.attSigma * gauss()))))
  const [ext, type] = pick([['pdf', 'application/pdf'], ['jpg', 'image/jpeg'], ['png', 'image/png'], ['docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'], ['zip', 'application/zip']])
  const a = { name: `${pick(VOCAB)}-${hex(4)}.${ext}`, type, bytes: randomBytes(size) }
  attPool.push(a)
  if (attPool.length > 400) attPool.shift()
  return a
}

let date0 = Date.UTC(2025, 11, 1)
function makeMessage(i: number, n: number): { raw: string; kind: string } {
  const date = date0 + Math.floor((i / n) * 365 * 86400_000) + ri(0, 3600_000)
  const u = rnd()
  const refs = rnd() < 0.33 ? [`In-Reply-To: <${hex(24)}@example.org>`, `References: <${hex(24)}@example.org> <${hex(24)}@example.org>`] : []
  if (u < GEN.newsletter) {
    const s = pick(SENDERS)
    const bnd = `=_alt_${hex(16)}`
    const rel = `=_rel_${hex(16)}`
    const blocks: string[] = []
    for (let k = 0; k < s.blocks; k++) {
      blocks.push(`<tr><td class="c${k % 10}" style="padding:16px 24px;border-bottom:1px solid #eee"><h2 class="c${(k + 3) % 10}" style="margin:0 0 8px;font-size:20px">${words(ri(30, 80))}</h2><p class="c${(k + 5) % 10}">${words(ri(300, 1400))}</p><a href="https://click.${s.domain}/c/${hex(48)}?u=${hex(32)}" class="btn" style="background:#1a73e8;color:#fff;padding:10px 18px;border-radius:4px">${pick(VOCAB)} ${pick(VOCAB)}</a><img src="https://img.${s.domain}/i/${hex(40)}.jpg" width="560" alt=""></td></tr>`)
    }
    const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>${s.css}</style></head><body style="margin:0;background:#f4f4f4"><center><table width="600" cellpadding="0" cellspacing="0" style="background:#fff">${s.logo ? '<tr><td><img src="cid:logo@news" width="200" alt="logo"></td></tr>' : ''}${blocks.join('\n')}</table>${s.footer.replace(/ID/g, hex(32))}<img src="https://t.${s.domain}/o/${hex(40)}.gif" width="1" height="1"></center></body></html>`
    const text = words(ri(1000, 5000))
    const alt = `--${bnd}\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: quoted-printable\r\n\r\n${qp(text)}\r\n--${bnd}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Transfer-Encoding: quoted-printable\r\n\r\n${qp(html)}\r\n--${bnd}--`
    const list = [`List-Unsubscribe: <https://${s.domain}/unsub?u=${hex(32)}>`, 'List-Unsubscribe-Post: List-Unsubscribe=One-Click']
    if (!s.logo) {
      return { kind: 'newsletter', raw: `${headers(s, ME, `${pick(VOCAB)} ${pick(VOCAB)} this week`, date, [...list, `Content-Type: multipart/alternative; boundary="${bnd}"`])}\r\n\r\n${alt}\r\n` }
    }
    const body = `--${rel}\r\nContent-Type: multipart/alternative; boundary="${bnd}"\r\n\r\n${alt}\r\n--${rel}\r\nContent-Type: image/png\r\nContent-Transfer-Encoding: base64\r\nContent-ID: <logo@news>\r\nContent-Disposition: inline; filename="logo.png"\r\n\r\n${b64lines(s.logo)}\r\n--${rel}--`
    return { kind: 'newsletter', raw: `${headers(s, ME, `${pick(VOCAB)} ${pick(VOCAB)} this week`, date, [...list, `Content-Type: multipart/related; boundary="${rel}"`])}\r\n\r\n${body}\r\n` }
  }
  const sent = rnd() < 0.12
  const other = pick(PEOPLE)
  const [from, to] = sent ? [ME, other] : [other, ME]
  const text = words(ri(400, 6000))
  if (u < GEN.newsletter + GEN.attach) {
    const bnd = `=_mix_${hex(16)}`
    const parts = [`--${bnd}\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: 8bit\r\n\r\n${text}`]
    for (let k = 0, m = ri(1, 3); k < m; k++) {
      const a = attachment()
      parts.push(`--${bnd}\r\nContent-Type: ${a.type}; name="${a.name}"\r\nContent-Transfer-Encoding: base64\r\nContent-Disposition: attachment; filename="${a.name}"\r\n\r\n${b64lines(a.bytes)}`)
    }
    return { kind: 'attach', raw: `${headers(from, to, `${pick(VOCAB)} ${pick(VOCAB)} (files)`, date, [...refs, `Content-Type: multipart/mixed; boundary="${bnd}"`])}\r\n\r\n${parts.join('\r\n')}\r\n--${bnd}--\r\n` }
  }
  return { kind: 'plain', raw: `${headers(from, to, `Re: ${pick(VOCAB)} ${pick(VOCAB)}`, date, [...refs, 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: 8bit'])}\r\n\r\n${text}\r\n` }
}

// ─────────────────────────────────────────────────────────────── codecs
const ALPHA = new Uint8Array(86)
for (let i = 0; i < 86; i++) ALPHA[i] = (ALPHABET as string).charCodeAt(i)
/** base86, the kernel's alphabet (scripts/lib/b86.mjs), into one Latin-1 string: fast enough for GBs. */
function b86(bytes: Uint8Array): string {
  const n = bytes.length, full = n >>> 2, rest = n & 3
  const out = new Uint8Array(full * 5 + (rest ? rest + 1 : 0))
  let o = 0
  for (let i = 0; i < full * 4; i += 4) {
    let v = ((bytes[i] << 24) >>> 0) + (bytes[i + 1] << 16) + (bytes[i + 2] << 8) + bytes[i + 3]
    const c4 = v % 86; v = (v - c4) / 86
    const c3 = v % 86; v = (v - c3) / 86
    const c2 = v % 86; v = (v - c2) / 86
    const c1 = v % 86; v = (v - c1) / 86
    out[o++] = ALPHA[v]; out[o++] = ALPHA[c1]; out[o++] = ALPHA[c2]; out[o++] = ALPHA[c3]; out[o++] = ALPHA[c4]
  }
  if (rest) {
    let v = 0
    for (let k = 0; k < 4; k++) v = v * 256 + (k < rest ? bytes[full * 4 + k] : 0)
    const ch = new Array<number>(5)
    for (let k = 4; k >= 0; k--) { ch[k] = ALPHA[v % 86]; v = Math.floor(v / 86) }
    for (let k = 0; k <= rest; k++) out[o++] = ch[k]
  }
  return Buffer.from(out.buffer, 0, o).toString('latin1')
}
const binToBytes = (s: string) => Buffer.from(s, 'latin1')
const bytesToBin = (b: Uint8Array) => Buffer.from(b.buffer, b.byteOffset, b.byteLength).toString('latin1')

async function pipe(bytes: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const out = new Response(new Blob([bytes as BlobPart]).stream().pipeThrough(stream))
  return new Uint8Array(await out.arrayBuffer())
}
const deflate = (b: Uint8Array, f: CompressionFormat = 'deflate-raw') => pipe(b, new CompressionStream(f))
const inflate = (b: Uint8Array, f: CompressionFormat = 'deflate-raw') => pipe(b, new DecompressionStream(f))

/** What the kernel writes into the block: `<` escaped, as UTF-8 bytes. */
const blockText = (s: string) => (s.includes('<') ? s.replace(/</g, '\\u003c') : s)
const utf8 = (s: string) => Buffer.byteLength(s, 'utf8')

// ─────────────────────────────────────────── blob split (cut and restore)
interface Cut { at: number; id: string; len: number }
const MIN_CUT = 2048
/**
 * Cut every base64 body of at least MIN_CUT decoded bytes out of a source.
 * A cut is kept only if re-encoding the bytes the way it is restored (76
 * columns, CRLF) gives back EXACTLY the text that was cut: the restore must
 * be byte-identical, or the part stays inline. Returns the skeleton.
 */
function cutBlobs(raw: string, put: (bytes: Uint8Array) => string, stats: { cut: number; kept: number }): { skel: string; cuts: Cut[] } {
  const cuts: Cut[] = []
  let skel = ''
  let from = 0
  const re = /Content-Transfer-Encoding:[ \t]*base64[^\r\n]*\r\n/gi
  for (let m; (m = re.exec(raw));) {
    const start = raw.indexOf('\r\n\r\n', m.index)
    if (start < 0) break
    const body0 = start + 4
    const end = raw.indexOf('\r\n--', body0)
    if (end < 0) break
    const text = raw.slice(body0, end)
    const bytes = Buffer.from(text, 'base64')
    if (bytes.length < MIN_CUT || b64lines(bytes) !== text) { stats.kept++; re.lastIndex = end; continue }
    skel += raw.slice(from, body0)
    cuts.push({ at: skel.length, id: put(bytes), len: bytes.length })
    from = end
    re.lastIndex = end
    stats.cut++
  }
  skel += raw.slice(from)
  return { skel, cuts }
}
function restore(skel: string, cuts: Cut[], get: (id: string) => Uint8Array): string {
  let out = '', from = 0
  for (const c of cuts) { out += skel.slice(from, c.at) + b64lines(get(c.id)); from = c.at }
  return out + skel.slice(from)
}

// ─────────────────────────────────────────────────────────────── measuring
const ms = (t: number) => (t < 10 ? t.toFixed(1) : Math.round(t).toLocaleString('en-US'))
const mb = (b: number) => (b / 1048576).toFixed(b < 10 * 1048576 ? 2 : 0)
const now = () => performance.now()
function mem(): number { GC(); GC(); const m = process.memoryUsage(); return m.heapUsed + m.external + m.arrayBuffers }
/** V8's (and so Chromium's) longest string: 2^29 - 24 characters. A save makes the whole file one string. */
const MAX_STRING = 2 ** 29 - 24
const fails = (e: unknown) => `fails (${(e as Error).name}: ${(e as Error).message.slice(0, 60)})`

// ─────────────────────────────────────────────── opening the file in Chromium
// Written to a temporary file piece by piece (it may be larger than one
// string can be), opened over file://, then: how long until DOMContentLoaded,
// how long to read and JSON.parse #bento-doc in the page, and how long to read
// and decode one blob block. The page is a bare shell, not the mail app.
let browser: any = null
async function browserOpen(docJson: string, blobs: Array<[string, string]>): Promise<string> {
  if (!browser) {
    const mod = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
    browser = await (mod.chromium ?? mod.default.chromium).launch()
  }
  const path = join(tmpdir(), `bento-mail-measure-${process.pid}.html`)
  const fd = openSync(path, 'w')
  const w = (x: string) => { writeSync(fd, x) }
  w('<!DOCTYPE html>\n<html><head><meta charset="utf-8"><title>measure</title>\n<script type="application/bento+json" id="bento-doc">\n')
  for (let i = 0; i < docJson.length; i += 1 << 24) w(blockText(docJson.slice(i, i + (1 << 24))))
  w('\n</script>\n')
  for (const [id, s] of blobs) w(`<script type="application/bento+json" id="b-${id}">\n"${s}"\n</script>\n`)
  w('</head><body>measure</body></html>\n')
  closeSync(fd)
  const fileMb = mb(statSync(path).size)
  const page = await browser.newPage()
  try {
    const t0 = now()
    await page.goto('file://' + path, { waitUntil: 'domcontentloaded', timeout: 600_000 })
    const dcl = now() - t0
    const r = await page.evaluate((first: string | null) => {
      let t = performance.now()
      const text = document.getElementById('bento-doc')!.textContent!
      const doc = JSON.parse(text)
      const parse = performance.now() - t
      let blob = -1
      if (first) {
        t = performance.now()
        const b = JSON.parse(document.getElementById('b-' + first)!.textContent!) as string
        blob = b.length ? performance.now() - t : -1
      }
      const mem = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? 0
      return { parse, blob, n: (doc.folders as Array<{ messages: unknown[] }>).reduce((a, f) => a + f.messages.length, 0), mem }
    }, blobs.length ? blobs.reduce((a, b) => (b[1].length > a[1].length ? b : a))[0] : null)
    return `${fileMb} MB file; DOMContentLoaded ${ms(dcl)} ms; read + JSON.parse #bento-doc ${ms(r.parse)} ms (${r.n} messages)` +
      (blobs.length ? `; read the largest blob block ${r.blob.toFixed(1)} ms` : '') + `; JS heap ${mb(r.mem)} MB`
  } finally {
    await page.close()
    unlinkSync(path)
  }
}

/**
 * --html-probe 500,1000,2500: no mail at all. A bare page carrying that many
 * MB of base86 in data blocks of 1 MB each (the shape blob blocks would have)
 * is written and opened in Chromium: how long the HTML parser takes to reach
 * DOMContentLoaded, and whether the renderer survives. Run on its own, so the
 * generator's memory does not crowd the browser.
 */
async function htmlProbe(sizes: number[]): Promise<void> {
  const mod = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
  const b = await (mod.chromium ?? mod.default.chromium).launch()
  const chunk = Buffer.alloc(1048576)
  for (let i = 0; i < chunk.length; i++) chunk[i] = ALPHA[(i * 7919 + (i >> 5)) % 86]
  const body = chunk.toString('latin1')
  for (const size of sizes) {
    const path = join(tmpdir(), `bento-mail-probe-${process.pid}.html`)
    const fd = openSync(path, 'w')
    writeSync(fd, '<!DOCTYPE html><html><head><meta charset="utf-8"><script type="application/bento+json" id="bento-doc">{}</script>\n')
    for (let i = 0; i < size; i++) writeSync(fd, `<script type="application/bento+json" id="b-${i}">\n"${body}"\n</script>\n`)
    writeSync(fd, '</head><body>probe</body></html>\n')
    closeSync(fd)
    const page = await b.newPage()
    let crashed = false
    page.on('crash', () => { crashed = true })
    const t0 = now()
    try {
      await page.goto('file://' + path, { waitUntil: 'domcontentloaded', timeout: 1_200_000 })
      const dcl = now() - t0
      const r = await page.evaluate(() => ({ n: document.scripts.length, heap: (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? 0 }))
      console.log(`| ${size.toLocaleString('en-US')} MB | ${r.n - 1} blocks | DOMContentLoaded ${ms(dcl)} ms; JS heap ${mb(r.heap)} MB |`)
    } catch (e) {
      console.log(`| ${size.toLocaleString('en-US')} MB | - | ${crashed ? 'renderer crashed' : fails(e)} |`)
    } finally {
      await page.close().catch(() => {})
      unlinkSync(path)
    }
  }
  await b.close()
}
if (process.argv.includes('--html-probe')) {
  await htmlProbe(arg('html-probe', '100,500,1000,2500').split(',').map(Number).filter((n) => n > 0))
  process.exit(0)
}

type Row = Record<string, string | number>
let sink: unknown = null
export const held = (): unknown => sink
const results: Array<{ n: number; rows: Row[]; notes: string[] }> = []

for (const N of SIZES) {
  console.log(`\n── ${N.toLocaleString('en-US')} messages ──`)
  seed = (SEED * 2654435761) >>> 0
  date0 = Date.UTC(2025, 11, 1)
  attPool.length = 0
  const notes: string[] = []
  const note = (x: string) => { notes.push(x); console.log(`  · ${x}`) }
  const rows: Row[] = []

  // generate + summarize, with the app's own summarize()
  let t = now()
  const doc: MailDoc = emptyDoc()
  const byRole = Object.fromEntries(doc.folders.map((f) => [f.role, f]))
  const counts: Record<string, number> = { plain: 0, newsletter: 0, attach: 0 }
  let rawBytes = 0, b64Bytes = 0
  for (let i = 0; i < N; i++) {
    const { raw, kind } = makeMessage(i, N)
    counts[kind]++
    rawBytes += raw.length
    const r = rnd()
    const folder = kind === 'plain' && raw.includes(`From: "${ME.name}"`) ? byRole.sent
      : r < 0.70 ? byRole.archive : r < 0.85 ? byRole.inbox : r < 0.97 ? byRole.archive : byRole.trash
    const m: StoredMessage = { id: `m-${i.toString(36)}`, raw, sum: summarize(raw), flags: { seen: rnd() < 0.9 }, labels: [], added: Date.now() }
    folder.messages.push(m)
  }
  for (const f of doc.folders) for (const m of f.messages) {
    const re = /base64[^\r\n]*\r\n(?:[^\r\n]+\r\n)*?\r\n/gi
    while (re.exec(m.raw)) {
      const end = m.raw.indexOf('\r\n--', re.lastIndex)
      if (end > 0) b64Bytes += end - re.lastIndex
    }
  }
  const genMs = now() - t
  const all = doc.folders.flatMap((f) => f.messages)
  console.log(`  generated in ${ms(genMs)} ms: ${counts.plain} plain, ${counts.newsletter} newsletters, ${counts.attach} with attachments; raw ${mb(rawBytes)} MB, of which base64 parts ${mb(b64Bytes)} MB; mean ${(rawBytes / N / 1024).toFixed(1)} KB/message`)
  note(`mix: ${counts.plain} plain, ${counts.newsletter} newsletters, ${counts.attach} with attachments; raw ${mb(rawBytes)} MB (base64 parts ${mb(b64Bytes)} MB), mean ${(rawBytes / N / 1024).toFixed(1)} KB per message`)

  // ── today
  {
    const base = mem()
    let size = 0, save = '', open = '', memo = '', text = ''
    try {
      t = now()
      const out = outgoing('doc', doc)
      text = blockText(JSON.stringify(out))
      size = utf8(text)
      save = ms(now() - t)
    } catch (e) { save = fails(e) }
    if (BROWSER) {
      // not timed above: the file is written and opened after the save is measured
      try { note(`today in Chromium: ${await browserOpen(JSON.stringify(outgoing('doc', doc)), [])}`) } catch (e) { note(`today in Chromium: ${fails(e)}`) }
    }
    if (text) {
      t = now()
      const r = parseDoc(text)
      open = ms(now() - t) + (r.ok ? '' : ` (refused: ${r.err})`)
      sink = r; text = ''
      memo = mb(mem() - base)
      sink = null
      if (r.ok) note(`today: parseDoc kept ${r.doc.folders.reduce((a, f) => a + f.messages.length, 0)} of ${N} messages`)
    } else { open = 'n/a (nothing could be written)'; memo = 'n/a' }
    text = ''
    rows.push({ variant: 'today (raw in #bento-doc)', doc: size ? mb(size) : `≥ ${mb(rawBytes)} (raw alone)`, blobs: '-', file: size ? mb(size) : '-', save, open, mem: memo, note: '' })
    console.log(`  today: ${JSON.stringify(rows.at(-1))}`)
  }

  // ── rawz: per-message deflate of raw, base86, in #bento-doc
  const zmap = new Map<string, string>()
  {
    let zIn = 0, zOut = 0
    t = now()
    for (const m of all) {
      const z = await deflate(binToBytes(m.raw))
      zIn += m.raw.length; zOut += z.length
      const zt = b86(z)
      // kept only while the result could still be one string (see MAX_STRING)
      if (zOut * 1.25 < MAX_STRING || zmap.size < 500) zmap.set(m.id, zt)
    }
    const compressMs = now() - t
    // gzip framing costs, once
    if (N === SIZES[0]) {
      let g = 0, d = 0
      for (const m of all.slice(0, 500)) { const b = binToBytes(m.raw); g += (await deflate(b, 'gzip')).length; d += (await deflate(b)).length }
      note(`gzip instead of deflate-raw: +${((g / d - 1) * 100).toFixed(2)}% (18 bytes of framing per message)`)
    }
    let size = 0, save = '', open = '', memo = '', text = ''
    const base = mem()
    if (zOut * 1.25 >= MAX_STRING) {
      // the compressed sources ALONE are longer than one string can be: not attempted
      save = `fails (not attempted: the rawz text alone is ${mb(zOut * 1.25)} MB, over the string limit)`
    } else try {
      const zdoc = { ...doc, folders: doc.folders.map((f) => ({ ...f, messages: f.messages.map(({ raw: _raw, ...m }) => ({ ...m, rawz: zmap.get(m.id)! })) })) } as unknown as MailDoc
      t = now()
      text = blockText(JSON.stringify(outgoing('doc', zdoc)))
      size = utf8(text)
      save = ms(now() - t)
    } catch (e) { save = fails(e) }
    if (text) {
      t = now()
      sink = JSON.parse(text)
      open = ms(now() - t)
      const keepText = text; text = ''
      memo = mb(mem() - base)
      sink = null; text = keepText
      // what TODAY's build does with it: the load contract, run for real
      const r = parseDoc(text)
      const kept = r.ok ? r.doc.folders.reduce((a, f) => a + f.messages.length, 0) : -1
      note(`rawz: today's parseDoc ${r.ok ? `opens it and KEEPS ${kept} of ${N} messages (the rest: "dropped, no source")` : `refuses it (${r.err})`}`)
    }
    // the cost a reader pays per opened message: base86 decode + inflate
    const sample = all.slice(0, Math.min(500, all.length))
    t = now()
    for (const m of sample) { const back = bytesToBin(await inflate(b86decode(zmap.get(m.id)!) as Uint8Array)); if (back !== m.raw) throw new Error('rawz round trip') }
    const perMsg = (now() - t) / sample.length
    text = ''
    zmap.clear()
    rows.push({ variant: 'rawz (deflate-raw + b86 per message, in #bento-doc)', doc: size ? mb(size) : `≥ ${mb(zOut * 1.25)} (rawz alone)`, blobs: '-', file: size ? mb(size) : '-', save, open: open ? `${open} (JSON.parse)` : 'n/a', mem: memo || 'n/a', note: `deflate ${ms(compressMs)} ms once; ${(zOut / zIn * 100).toFixed(1)}% of raw; open a message +${perMsg.toFixed(2)} ms` })
    console.log(`  rawz: ${JSON.stringify(rows.at(-1))}`)
  }

  // ── whole: today's text deflated as one body
  {
    let row: Row
    try {
      t = now()
      const text = JSON.stringify(outgoing('doc', doc))
      const z = await deflate(Buffer.from(text, 'utf8'))
      const body = b86(z)
      const save = now() - t
      t = now()
      const back = Buffer.from(await inflate(b86decode(body) as Uint8Array)).toString('utf8')
      const r = parseDoc(back)
      const open = now() - t
      row = { variant: 'whole (one deflated body)', doc: mb(body.length), blobs: '-', file: mb(body.length), save: ms(save), open: ms(open) + (r.ok ? '' : ' refused'), mem: 'all of today, plus the body', note: 'every open inflates and parses everything' }
    } catch (e) {
      row = { variant: 'whole (one deflated body)', doc: '-', blobs: '-', file: '-', save: fails(e), open: 'n/a', mem: 'n/a', note: 'needs today\'s text as one string first' }
    }
    rows.push(row)
    console.log(`  whole: ${JSON.stringify(row)}`)
  }

  // ── blobs: cut base64 parts out, content-addressed, deflated skeletons
  {
    const blobs = new Map<string, string>() // sha256 -> b86 text
    let blobBytes = 0, refs = 0, refBytes = 0
    const stats = { cut: 0, kept: 0 }
    const put = (bytes: Uint8Array): string => {
      refs++; refBytes += bytes.length
      const id = createHash('sha256').update(bytes).digest('base64url').slice(0, 43)
      if (!blobs.has(id)) { blobs.set(id, b86(bytes)); blobBytes += bytes.length }
      return id
    }
    t = now()
    const skel = new Map<string, { s: string; cuts: Cut[] }>()
    for (const m of all) {
      const { skel: s, cuts } = cutBlobs(m.raw, put, stats)
      skel.set(m.id, { s: b86(await deflate(binToBytes(s))), cuts })
    }
    const ingestMs = now() - t
    const bdoc = { ...doc, folders: doc.folders.map((f) => ({ ...f, messages: f.messages.map(({ raw: _raw, ...m }) => {
      const k = skel.get(m.id)!
      return k.cuts.length ? { ...m, rawz: k.s, cuts: k.cuts.map((c) => [c.at, c.id]) } : { ...m, rawz: k.s }
    }) })) } as unknown as MailDoc
    const base = mem()
    t = now()
    let text = blockText(JSON.stringify(outgoing('doc', bdoc)))
    // one data block per blob: <script type="application/bento+json" id="b-…">"…"</script>
    let blobFile = 0
    for (const [id, s] of blobs) blobFile += s.length + 2 + `<script type="application/bento+json" id="b-${id}">\n\n</script>\n`.length
    const save = now() - t
    const size = utf8(text)
    t = now()
    sink = JSON.parse(text)
    const open = now() - t
    text = ''
    const memo = mem() - base
    sink = null
    // restore every message that has cuts, byte for byte, from what was stored
    const byId = new Map(all.map((m) => [m.id, m]))
    let restored = 0, rt = 0
    t = now()
    for (const [id, k] of skel) {
      if (!k.cuts.length) continue
      const s = bytesToBin(await inflate(b86decode(k.s) as Uint8Array))
      const back = restore(s, k.cuts, (bid) => b86decode(blobs.get(bid)!) as Uint8Array)
      if (back !== byId.get(id)!.raw) throw new Error(`blob restore differs for ${id}`)
      restored++
      if (restored >= 300) break
    }
    rt = restored ? (now() - t) / restored : 0
    const dedup = refs ? `${refs} parts cut, ${blobs.size} distinct (${((1 - blobBytes / refBytes) * 100).toFixed(0)}% of their bytes saved by storing repeats once)` : 'no parts cut'
    rows.push({ variant: 'blobs (deflated skeleton in #bento-doc; parts as binary, deduped, own blocks)', doc: mb(size), blobs: mb(blobFile), file: mb(size + blobFile), save: ms(save), open: `${ms(open)} (JSON.parse of #bento-doc)`, mem: mb(memo), note: `ingest ${ms(ingestMs)} ms once; ${dedup}; ${stats.kept} kept inline; restore a message with parts ${rt.toFixed(2)} ms` })

    note(`blobs: largest single blob block ${mb(Math.max(...[...blobs.values()].map((s) => s.length), 0))} MB; ${blobs.size} blocks; decoded attachment bytes ${mb(blobBytes)} MB`)
    console.log(`  blobs: ${JSON.stringify(rows.at(-1))}`)
    // ── shelves: the skeletons leave #bento-doc too, in blocks of SHELF
    // messages; #bento-doc keeps the summaries, flags and labels a list needs
    {
      const SHELF = 500
      const shelves: string[] = []
      const where = new Map<string, string>()
      let cur: Array<[string, Array<[number, string]>]> = []
      const flush = () => { if (cur.length) { shelves.push(JSON.stringify(cur)); cur = [] } }
      for (const m of all) {
        const k = skel.get(m.id)!
        where.set(m.id, `s${shelves.length}:${cur.length}`)
        cur.push([k.s, k.cuts.map((c) => [c.at, c.id])])
        if (cur.length === SHELF) flush()
      }
      flush()
      const sdoc = { ...doc, folders: doc.folders.map((f) => ({ ...f, messages: f.messages.map(({ raw: _raw, ...m }) => ({ ...m, src: where.get(m.id)! })) })) } as unknown as MailDoc
      const sbase = mem()
      t = now()
      let stext = blockText(JSON.stringify(outgoing('doc', sdoc)))
      let shelfFile = 0
      for (let i = 0; i < shelves.length; i++) shelfFile += shelves[i].length + `<script type="application/bento+json" id="bento-shelf-${i}">\n\n</script>\n`.length
      const ssave = now() - t
      const ssize = utf8(stext)
      t = now()
      sink = JSON.parse(stext)
      const sopen = now() - t
      stext = ''
      const smem = mem() - sbase
      sink = null
      // open one message cold: parse its shelf, inflate, restore its parts
      const probe = all.filter((m) => skel.get(m.id)!.cuts.length).slice(0, 20)
      t = now()
      for (const m of probe) {
        const [si, mi] = where.get(m.id)!.slice(1).split(':').map(Number)
        const [z, cuts] = (JSON.parse(shelves[si]) as Array<[string, Array<[number, string]>]>)[mi]
        const back = restore(bytesToBin(await inflate(b86decode(z) as Uint8Array)), cuts.map(([at, id]) => ({ at, id, len: 0 })), (bid) => b86decode(blobs.get(bid)!) as Uint8Array)
        if (back !== m.raw) throw new Error(`shelf restore differs for ${m.id}`)
      }
      const cold = probe.length ? (now() - t) / probe.length : 0
      rows.push({ variant: `shelves (as blobs, and the skeletons in blocks of ${SHELF} messages)`, doc: mb(ssize), blobs: mb(blobFile + shelfFile), file: mb(ssize + blobFile + shelfFile), save: ms(ssave), open: `${ms(sopen)} (JSON.parse of #bento-doc)`, mem: mb(smem), note: `${shelves.length} shelf blocks; open a message with parts, cold (parse its shelf, inflate, restore) ${cold.toFixed(1)} ms` })
      console.log(`  shelves: ${JSON.stringify(rows.at(-1))}`)
    }
    if (BROWSER && size + blobFile > BROWSER_MAX) {
      note(`blobs in Chromium: not attempted, a ${mb(size + blobFile)} MB file (over --browser-max ${mb(BROWSER_MAX)} MB)`)
    } else if (BROWSER) {
      try { note(`blobs in Chromium: ${await browserOpen(JSON.stringify(outgoing('doc', bdoc)), [...blobs])}`) } catch (e) { note(`blobs in Chromium: ${fails(e)}`) }
    }
  }
  results.push({ n: N, rows, notes })
  zmap.clear()
  for (const f of doc.folders) f.messages.length = 0
}

if (browser) await browser.close()

// ─────────────────────────────────────────────────────────────── the table
console.log(`\nnode ${process.version}, seed ${SEED}. Sizes in MB (2^20 bytes), times in ms, one run.\n`)
console.log('| messages | variant | #bento-doc | blob blocks | file | save | open | heap after open | notes |')
console.log('|---:|---|---:|---:|---:|---|---|---:|---|')
for (const r of results) {
  for (const row of r.rows) console.log(`| ${r.n.toLocaleString('en-US')} | ${row.variant} | ${row.doc} | ${row.blobs} | ${row.file} | ${row.save} | ${row.open} | ${row.mem} | ${row.note} |`)
}
console.log('')
for (const r of results) for (const n of r.notes) console.log(`- ${r.n.toLocaleString('en-US')}: ${n}`)
if (JSON_OUT) writeFileSync(JSON_OUT, JSON.stringify({ node: process.version, seed: SEED, gen: GEN, results }, null, 2))
