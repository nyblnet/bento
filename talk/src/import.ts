// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Import a conversation's history from another messenger's export: a Slack
// export ZIP, a DiscordChatExporter JSON, a WhatsApp chat .txt (or the .zip
// WhatsApp writes around it), a Telegram Desktop result.json.
//
// PURE: no DOM, no network. It runs in the browser and in node (the rig,
// scripts/test-talk-import.ts), and reads nothing but the bytes it is given.
//
// THE RULES IT FOLLOWS, and each is the talk's own:
//
// 1. EVERYTHING IN AN EXPORT IS SOMEONE ELSE'S TEXT. A message, a name, a
//    channel name, a file name: plain text, kept as a message's `text` (which
//    md.ts reads as data, never HTML). Slack's own markup (`<@U1>`, `<url|x>`,
//    `&lt;`) is turned into the plain text it stands for, never into ours.
//
// 2. NOTHING IS FETCHED. A Slack file is a `url_private` on Slack's servers;
//    an export names it, and so does the import: one plain line per file,
//    `📎 name`. No address an export holds is ever followed.
//
// 3. AN EXPORT IS UNTRUSTED INPUT, so it is bounded before it is believed. The
//    ZIP reader is ours and small: stored and deflate entries only, zip64 and
//    encryption refused with a reason, a cap on entries and on the bytes it
//    unpacks — counted as they stream, so a zip bomb is stopped by what it
//    produces, not by what its header claims. An entry whose name is a path
//    out (`../`, `/abs`, `C:\`) is ignored (nothing is written to disk anyway;
//    such a name is a sign of a hostile archive, not of an export).
//
// 4. AN IMPORTED AUTHOR IS A CLAIM, as every author is, and it is marked as
//    imported. Each source person gets a DETERMINISTIC synthetic author id
//    (`imp-` + a hash of source, scope and their id there), so importing the
//    same export twice names the same people the same way, and an imported
//    author can never be a local one (local ids are `u…`). Every imported
//    message carries the additive field `imported: { from }`, which the view
//    shows as a badge so nobody mistakes it for something said in this talk.
//
// 5. IT ONLY ADDS. Each source channel becomes a NEW talk channel, its name
//    de-duplicated against the talk's; an existing channel's messages are
//    never touched.

import {
  cleanChannelName, uid, MAX_TEXT, type TalkDoc, type Channel, type Message,
} from './model.ts'

export type ImportSource = 'slack' | 'discord' | 'whatsapp' | 'telegram'

/** The field an imported message carries. Additive: a build that does not
 *  know it keeps it and shows the message as any other. */
export interface ImportMark { from: ImportSource }

export const SOURCE_NAMES: Record<ImportSource, string> = {
  slack: 'Slack', discord: 'Discord', whatsapp: 'WhatsApp', telegram: 'Telegram',
}

/** The bounds. Every one is a refusal or a count of what was dropped, never
 *  a silent cut. The rig lowers some of them to test them cheaply. */
export interface ImportLimits {
  /** bytes the ZIP reader may unpack in total, counted while streaming */
  unpacked: number
  /** central-directory entries a ZIP may list */
  entries: number
  /** messages one import adds; beyond it the oldest are dropped and counted */
  messages: number
  /** channels one import adds; beyond it the rest are dropped and counted */
  channels: number
  /** the size of a file that is not a ZIP (a JSON or a .txt) */
  plain: number
  /** the size of a ZIP itself (a WhatsApp zip carries media it never reads) */
  archive: number
}

export const LIMITS: ImportLimits = {
  unpacked: 64 * 1024 * 1024,
  entries: 50_000,
  messages: 100_000,
  channels: 500,
  plain: 64 * 1024 * 1024,
  archive: 512 * 1024 * 1024,
}

export type ImportErrorCode =
  | 'empty' | 'unknown' | 'json' | 'zip' | 'zip64' | 'encrypted' | 'method'
  | 'too-large' | 'too-many-entries' | 'nothing'

export interface ImportError { code: ImportErrorCode; detail?: string }

/** One message as read from an export, before it has a talk id. */
export interface PlanMessage {
  /** its id in the source, unique within its channel; `reKey` names one */
  key: string
  by: string
  name: string
  at: number
  text: string
  reKey?: string
  edited?: number
}

export interface PlanChannel {
  name: string
  topic?: string
  messages: PlanMessage[]
  /** messages the export lists with no id or no time a Date can hold */
  unread?: number
}

export interface Dropped {
  /** messages over the cap (the oldest go) */
  messages: number
  /** messages whose text was cut at MAX_TEXT */
  truncated: number
  /** channels over the cap, with their messages */
  channels: number
  /** archive entries ignored for a name that leads out of the archive */
  unsafe: number
  /** messages left out for having no id or no time a Date can hold */
  untimed: number
}

export interface ImportPlan {
  from: ImportSource
  channels: PlanChannel[]
  messages: number
  people: number
  dropped: Dropped
}

export type ReadResult = { ok: true; plan: ImportPlan } | { ok: false; error: ImportError }

export interface ImportSummary {
  from: ImportSource
  channels: number
  messages: number
  people: number
  dropped: Dropped
  /** the talk channels made, in order */
  channelIds: string[]
}

class ImportFail extends Error {
  code: ImportErrorCode
  detail?: string
  constructor(code: ImportErrorCode, detail?: string) {
    super(detail ? `${code}: ${detail}` : code)
    this.code = code
    this.detail = detail
  }
}

const isObj = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v)
const str = (v: unknown): string => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '')

// ───────────────────────────────────────────────────────────────── identity

/** A 53-bit-ish string hash (cyrb53), base 36: deterministic, no crypto
 *  needed, sync, the same in every engine. */
function hash(s: string): string {
  let h1 = 0xdeadbeef ^ s.length
  let h2 = 0x41c6ce57 ^ s.length
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    h1 = Math.imul(h1 ^ c, 2654435761)
    h2 = Math.imul(h2 ^ c, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return (h2 >>> 0).toString(36).padStart(7, '0') + (h1 >>> 0).toString(36).padStart(7, '0')
}

/** The author id an imported person writes under: the same for the same
 *  person in the same source every time, and never a local `u…` id. */
export const importedAuthorId = (from: ImportSource, scope: string, id: string): string =>
  'imp-' + hash(`${from}\u001f${scope}\u001f${id}`)

// Controls, bidi marks and overrides, the BOM: never in a name.
const UNSEEN = /[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g

/** One line of text, nothing invisible, at most `max` characters. */
function oneLine(v: unknown, max: number): string {
  const s = str(v).replace(/[\r\n\t]+/g, ' ').replace(UNSEEN, '').replace(/\s+/g, ' ').trim()
  return [...s].slice(0, max).join('')
}

/** A message body: newlines kept, NULs and the BOM out. */
const body = (v: unknown): string => str(v).replace(/\r\n?/g, '\n').replace(/[\u0000\ufeff]/g, '')

/** A file an export names: one plain line, never a link. */
const fileLine = (name: unknown): string => {
  const base = str(name).split(/[\\/]/).pop() ?? ''
  const shown = oneLine(base, 200)
  return shown ? '📎 ' + shown : ''
}

const NAME_MAX = 60

/** A time a Date can hold. An export's number can be anything, and a time
 *  past ±8.64e15 ms is finite yet makes `new Date(at).toISOString()` throw,
 *  which would take the channel's rendering and the Markdown export with it. */
const MAX_TIME = 8.64e15
export const validTime = (n: number): boolean => Number.isFinite(n) && Math.abs(n) <= MAX_TIME

// ───────────────────────────────────────────────────────────────── the ZIP

export interface ZipEntry { name: string; method: number; csize: number; size: number; offset: number }

interface Zip { bytes: Uint8Array; entries: ZipEntry[]; unsafe: number; left: { n: number } }

const u16 = (b: Uint8Array, i: number): number => b[i] | (b[i + 1] << 8)
const u32 = (b: Uint8Array, i: number): number => (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0

export const isZip = (b: Uint8Array): boolean =>
  b.length >= 4 && b[0] === 0x50 && b[1] === 0x4b && (b[2] === 3 || b[2] === 5) && (b[3] === 4 || b[3] === 6)

/** A name that stays inside the archive: relative, no `.`/`..` segment, no
 *  backslash, no drive, no control character. */
export function safeEntryName(name: string): boolean {
  if (!name || name.includes('\\') || name.startsWith('/') || /^[A-Za-z]:/.test(name)) return false
  if (/[\u0000-\u001f]/.test(name)) return false
  return name.split('/').every((seg, i, all) => (seg !== '.' && seg !== '..') && (seg !== '' || i === all.length - 1))
}

/** Read the central directory. Throws ImportFail. */
function openZip(bytes: Uint8Array, limits: ImportLimits): Zip {
  const len = bytes.length
  let eocd = -1
  for (let i = len - 22; i >= Math.max(0, len - 22 - 65535); i--) {
    if (u32(bytes, i) === 0x06054b50) { eocd = i; break }
  }
  if (eocd < 0) throw new ImportFail('zip', 'no end of central directory')
  if (eocd >= 20 && u32(bytes, eocd - 20) === 0x07064b50) throw new ImportFail('zip64')
  const count = u16(bytes, eocd + 10)
  const cdSize = u32(bytes, eocd + 12)
  const cdAt = u32(bytes, eocd + 16)
  if (count === 0xffff || cdSize === 0xffffffff || cdAt === 0xffffffff) throw new ImportFail('zip64')
  if (count > limits.entries) throw new ImportFail('too-many-entries', String(count))
  if (cdAt + cdSize > len) throw new ImportFail('zip', 'central directory out of bounds')
  const dec = new TextDecoder('utf-8')
  const entries: ZipEntry[] = []
  let unsafe = 0
  let p = cdAt
  for (let k = 0; k < count; k++) {
    if (p + 46 > len || u32(bytes, p) !== 0x02014b50) throw new ImportFail('zip', 'broken central directory')
    const flags = u16(bytes, p + 8)
    const method = u16(bytes, p + 10)
    const csize = u32(bytes, p + 20)
    const size = u32(bytes, p + 24)
    const nlen = u16(bytes, p + 28)
    const xlen = u16(bytes, p + 30)
    const clen = u16(bytes, p + 32)
    const offset = u32(bytes, p + 42)
    if (p + 46 + nlen > len) throw new ImportFail('zip', 'broken central directory')
    const name = dec.decode(bytes.subarray(p + 46, p + 46 + nlen))
    p += 46 + nlen + xlen + clen
    if (csize === 0xffffffff || size === 0xffffffff || offset === 0xffffffff) throw new ImportFail('zip64')
    if (flags & 1) throw new ImportFail('encrypted')
    if (name.endsWith('/')) continue
    if (!safeEntryName(name)) { unsafe++; continue }
    entries.push({ name, method, csize, size, offset })
  }
  return { bytes, entries, unsafe, left: { n: limits.unpacked } }
}

/** One entry's bytes, unpacked against the archive's byte budget. */
async function unpack(zip: Zip, e: ZipEntry): Promise<Uint8Array> {
  const b = zip.bytes
  const h = e.offset
  if (h + 30 > b.length || u32(b, h) !== 0x04034b50) throw new ImportFail('zip', `no local header for ${oneLine(e.name, 80)}`)
  const start = h + 30 + u16(b, h + 26) + u16(b, h + 28)
  const end = start + e.csize
  if (end > b.length) throw new ImportFail('zip', `${oneLine(e.name, 80)} runs past the end of the archive`)
  const data = b.subarray(start, end)
  if (e.method === 0) {
    if (data.length > zip.left.n) throw new ImportFail('too-large')
    zip.left.n -= data.length
    return data
  }
  if (e.method !== 8) throw new ImportFail('method', `${oneLine(e.name, 80)} (method ${e.method})`)
  const reader = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader()
  const parts: Uint8Array[] = []
  let n = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      n += value.length
      // counted as it streams: the header's size is the archive's claim
      if (n > zip.left.n) { await reader.cancel().catch(() => {}); throw new ImportFail('too-large') }
      parts.push(value)
    }
  } catch (err) {
    if (err instanceof ImportFail) throw err
    throw new ImportFail('zip', `${oneLine(e.name, 80)} could not be unpacked`)
  }
  zip.left.n -= n
  const out = new Uint8Array(n)
  let at = 0
  for (const x of parts) { out.set(x, at); at += x.length }
  return out
}

const text = (b: Uint8Array): string => new TextDecoder('utf-8').decode(b)

function json(src: string, where: string): unknown {
  try { return JSON.parse(src) } catch (e) {
    throw new ImportFail('json', `${where}: ${(e as Error).message}`.slice(0, 200))
  }
}

// ───────────────────────────────────────────────────────────────── Slack

interface SlackUser { name: string; team: string }

/** Slack's message markup → the plain text it stands for. One pass, so a
 *  decoded `&lt;` is never read again as the start of a token. */
export function slackText(s: string, users: Map<string, SlackUser>, chans: Map<string, string>): string {
  return s.replace(/<([^<>]*)>|&(lt|gt|amp);/g, (_all, inner: string | undefined, ent: string | undefined) => {
    if (ent) return ent === 'lt' ? '<' : ent === 'gt' ? '>' : '&'
    const raw = inner ?? ''
    const bar = raw.indexOf('|')
    const target = bar < 0 ? raw : raw.slice(0, bar)
    const label = unent(bar < 0 ? '' : raw.slice(bar + 1))
    if (target.startsWith('@')) return '@' + (label || users.get(target.slice(1))?.name || target.slice(1))
    if (target.startsWith('#')) return '#' + (label || chans.get(target.slice(1)) || target.slice(1))
    if (target.startsWith('!')) {
      const k = target.slice(1)
      if (k.startsWith('subteam^')) return label || '@team'
      if (k.startsWith('date^')) return label
      return '@' + (label || k)
    }
    const url = unent(target)
    if (url.startsWith('mailto:') && (!label || label === url.slice(7))) return url.slice(7)
    if (!label || label === url) return url
    return `${label} (${url})`
  })
}
const unent = (s: string): string => s.replace(/&(lt|gt|amp);/g, (_a, e: string) => (e === 'lt' ? '<' : e === 'gt' ? '>' : '&'))

const tsMs = (ts: unknown): number => {
  const n = Number(str(ts))
  return Number.isFinite(n) ? Math.round(n * 1000) : NaN
}

async function readSlack(zip: Zip): Promise<PlanChannel[]> {
  // An export may sit inside one top folder: find where channels.json /
  // users.json are, and read from there.
  const meta = zip.entries.find((e) => /(^|\/)(channels|users)\.json$/.test(e.name))
  const root = meta ? meta.name.slice(0, meta.name.lastIndexOf('/') + 1) : ''
  const at = (n: string): ZipEntry | undefined => zip.entries.find((e) => e.name === root + n)
  const list = async (n: string): Promise<unknown[]> => {
    const e = at(n)
    if (!e) return []
    const v = json(text(await unpack(zip, e)), n)
    return Array.isArray(v) ? v : []
  }

  const users = new Map<string, SlackUser>()
  for (const u of await list('users.json')) {
    if (!isObj(u)) continue
    const id = str(u.id)
    const prof = isObj(u.profile) ? u.profile : {}
    const name = oneLine(str(prof.display_name) || str(prof.real_name) || str(u.real_name) || str(u.name) || id, NAME_MAX)
    if (id) users.set(id, { name, team: str(u.team_id) })
  }
  const chanNames = new Map<string, string>()
  const topics = new Map<string, string>()
  const dmNames = new Map<string, string>()
  for (const file of ['channels.json', 'groups.json', 'mpims.json']) {
    for (const c of await list(file)) {
      if (!isObj(c)) continue
      const name = str(c.name)
      if (str(c.id) && name) chanNames.set(str(c.id), name)
      const t = isObj(c.purpose) && str(c.purpose.value) ? str(c.purpose.value) : isObj(c.topic) ? str(c.topic.value) : ''
      if (name && t) topics.set(name, t)
    }
  }
  for (const c of await list('dms.json')) {
    if (!isObj(c) || !str(c.id)) continue
    const who = (Array.isArray(c.members) ? c.members : []).map((m) => users.get(str(m))?.name || str(m)).filter(Boolean)
    dmNames.set(str(c.id), 'dm-' + who.join('-'))
  }

  // the dated files, by channel folder
  const day = /^(.+)\/(\d{4}-\d{2}-\d{2})\.json$/
  const byDir = new Map<string, ZipEntry[]>()
  for (const e of zip.entries) {
    if (!e.name.startsWith(root)) continue
    const m = day.exec(e.name.slice(root.length))
    if (!m || m[1].includes('/')) continue
    let l = byDir.get(m[1])
    if (!l) byDir.set(m[1], (l = []))
    l.push(e)
  }
  const out: PlanChannel[] = []
  for (const dir of [...byDir.keys()].sort()) {
    const messages: PlanMessage[] = []
    let unread = 0
    const files = byDir.get(dir)!.sort((a, b) => (a.name < b.name ? -1 : 1))
    for (const f of files) {
      const arr = json(text(await unpack(zip, f)), f.name.slice(root.length))
      if (!Array.isArray(arr)) throw new ImportFail('json', `${oneLine(f.name.slice(root.length), 80)} is not a list of messages`)
      for (const m of arr) {
        if (!isObj(m)) continue
        const key = str(m.ts)
        const at = tsMs(m.ts)
        if (!key || !validTime(at)) { unread++; continue }
        const uidS = str(m.user) || str(m.bot_id)
        const user = users.get(uidS)
        const prof = isObj(m.user_profile) ? m.user_profile : {}
        const bot = isObj(m.bot_profile) ? m.bot_profile : {}
        const name = oneLine(user?.name || str(prof.display_name) || str(prof.real_name) || str(m.username) || str(bot.name) || uidS, NAME_MAX)
        const lines = [slackText(body(m.text), users, chanNames)]
        for (const file of Array.isArray(m.files) ? m.files : []) {
          if (isObj(file)) lines.push(fileLine(str(file.name) || str(file.title)))
        }
        const pm: PlanMessage = {
          key, at, name,
          by: importedAuthorId('slack', user?.team || str(m.team) || '', uidS || name),
          text: lines.filter(Boolean).join('\n'),
        }
        const thread = str(m.thread_ts)
        if (thread && thread !== key) pm.reKey = thread
        const ed = isObj(m.edited) ? tsMs(m.edited.ts) : NaN
        if (validTime(ed)) pm.edited = ed
        messages.push(pm)
      }
    }
    const name = dmNames.get(dir) ?? dir
    const topic = topics.get(dir)
    out.push({ name, ...(topic ? { topic: oneLine(slackText(topic, users, chanNames), 200) } : {}), messages, unread })
  }
  return out
}

// ───────────────────────────────────────────────────────────────── Discord

function readDiscord(v: Record<string, unknown>): PlanChannel[] {
  const ch = isObj(v.channel) ? v.channel : {}
  const guild = isObj(v.guild) ? v.guild : {}
  const messages: PlanMessage[] = []
  let unread = 0
  for (const m of v.messages as unknown[]) {
    if (!isObj(m)) continue
    const a = isObj(m.author) ? m.author : {}
    const key = str(m.id)
    const at = Date.parse(str(m.timestamp))
    if (!key || !validTime(at)) { unread++; continue }
    const names = new Map<string, string>()
    for (const x of Array.isArray(m.mentions) ? m.mentions : []) {
      if (isObj(x) && str(x.id)) names.set(str(x.id), oneLine(str(x.nickname) || str(x.name), NAME_MAX))
    }
    // DiscordChatExporter writes mentions out already; raw tokens are read too
    const content = body(m.content)
      .replace(/<@!?(\d+)>/g, (_a, id: string) => '@' + (names.get(id) || id))
      .replace(/<a?(:\w+:)\d+>/g, '$1')
    const lines = [content]
    for (const f of Array.isArray(m.attachments) ? m.attachments : []) {
      if (isObj(f)) lines.push(fileLine(str(f.fileName) || str(f.filename)))
    }
    const pm: PlanMessage = {
      key, at,
      by: importedAuthorId('discord', '', str(a.id) || str(a.name)),
      name: oneLine(str(a.nickname) || str(a.name), NAME_MAX) || oneLine(a.id, NAME_MAX) || 'Discord',
      text: lines.filter(Boolean).join('\n'),
    }
    const ref = isObj(m.reference) ? str(m.reference.messageId) : ''
    if (ref) pm.reKey = ref
    const ed = Date.parse(str(m.timestampEdited))
    if (validTime(ed)) pm.edited = ed
    messages.push(pm)
  }
  const name = str(ch.name) || str(guild.name) || 'discord'
  const topic = oneLine(ch.topic, 200)
  return [{ name, ...(topic ? { topic } : {}), messages, unread }]
}

// ───────────────────────────────────────────────────────────────── WhatsApp

// `[31/12/2020, 23:59:59] Ana: hi`  (iOS)
const WA_IOS = /^[\u200e\u200f]*\[(\d{1,4})[./-](\d{1,2})[./-](\d{1,4}),?\s+(\d{1,2})[:.](\d{2})(?:[:.](\d{2}))?\s*([AaPp]\.?\s?[Mm]\.?)?\]\s?(.*)$/
// `31/12/2020, 23:59 - Ana: hi`  or  `12/31/20, 11:59 PM - Ana: hi`  (Android)
const WA_ANDROID = /^[\u200e\u200f]*(\d{1,4})[./-](\d{1,2})[./-](\d{1,4}),?\s+(\d{1,2})[:.](\d{2})(?:[:.](\d{2}))?\s*([AaPp]\.?\s?[Mm]\.?)?\s[-–]\s(.*)$/

interface WaLine { a: number; b: number; c: number; h: number; mi: number; s: number; ampm: string; rest: string }

function waHeader(line: string): WaLine | null {
  const m = WA_IOS.exec(line) ?? WA_ANDROID.exec(line)
  // a clock no phone writes is not a header: the line is a message's text
  if (!m || +m[4] > 24 || +m[5] > 59 || (m[6] !== undefined && +m[6] > 59)) return null
  return { a: +m[1], b: +m[2], c: +m[3], h: +m[4], mi: +m[5], s: m[6] ? +m[6] : 0, ampm: (m[7] ?? '').replace(/[.\s]/g, '').toLowerCase(), rest: m[8] }
}

/** Does this text read as a WhatsApp chat? (A header on one of its first lines.) */
export const looksLikeWhatsApp = (src: string): boolean =>
  src.split('\n', 20).some((l) => waHeader(l.replace(/\r$/, '')) !== null)

/**
 * The chat, read with the exporter's LOCAL time: WhatsApp writes the clock of
 * the phone that exported it, with no zone, and the person importing is the
 * one it is most likely to be right for. Day and month: a first number over
 * 12 means day first, a second over 12 month first; when nothing tells,
 * AM/PM (a US-style export) means month first, and otherwise day first.
 */
export function readWhatsApp(src: string, fileName: string): PlanChannel[] {
  const lines = src.replace(/^\ufeff/, '').split(/\r?\n/)
  const heads = lines.map(waHeader)
  let dayFirst: boolean | null = null
  let ymd = false
  for (const h of heads) {
    if (!h) continue
    if (h.a > 31) { ymd = true; break }
    if (h.a > 12) { dayFirst = true; break }
    if (h.b > 12) { dayFirst = false; break }
  }
  if (dayFirst === null && !ymd) dayFirst = !heads.some((h) => h?.ampm)
  const messages: PlanMessage[] = []
  let last: PlanMessage | null = null
  heads.forEach((h0, i) => {
    let h = h0
    const ymdOf = (x: WaLine): number[] => (ymd ? [x.a, x.b, x.c] : dayFirst ? [x.c, x.b, x.a] : [x.c, x.a, x.b])
    // a date no calendar holds (month 13, day 0) is a message's text, not a header
    if (h) { const [, mo0, d0] = ymdOf(h); if (mo0 < 1 || mo0 > 12 || d0 < 1 || d0 > 31) h = null }
    if (!h) {
      if (last) last.text += '\n' + lines[i]
      return
    }
    const [y, mo, d] = ymdOf(h)
    const year = y < 100 ? 2000 + y : y
    let hour = h.h % 24
    if (h.ampm === 'pm' && hour < 12) hour += 12
    if (h.ampm === 'am' && hour === 12) hour = 0
    const at = new Date(year, mo - 1, d, hour, h.mi, h.s).getTime()
    const rest = h.rest.replace(/^[\u200e\u200f]+/, '')
    const colon = rest.indexOf(': ')
    // a line with no `Name: ` is WhatsApp's own notice (encryption, joins)
    const who = colon > 0 ? oneLine(rest.slice(0, colon), NAME_MAX) : 'WhatsApp'
    const said = colon > 0 ? rest.slice(colon + 2) : rest
    last = {
      key: String(i), at, name: who,
      by: importedAuthorId('whatsapp', '', colon > 0 ? who : ''),
      text: said.replace(/^[\u200e\u200f]+/, ''),
    }
    messages.push(last)
  })
  // the file's last newline is not part of its last message
  for (const m of messages) m.text = body(m.text).replace(/\n+$/, '')
  const base = fileName.replace(/^.*[\\/]/, '').replace(/\.(txt|zip)$/i, '')
  const withWho = /^WhatsApp Chat\s*(?:with|-)\s*(.+)$/i.exec(base)
  const name = withWho ? 'whatsapp-' + withWho[1] : base && base !== '_chat' ? base : 'whatsapp'
  return [{ name, messages }]
}

// ───────────────────────────────────────────────────────────────── Telegram

/** Telegram's text: a string, or a list of strings and entities. */
function tgText(v: unknown): string {
  if (typeof v === 'string') return v
  if (!Array.isArray(v)) return ''
  return v.map((part) => {
    if (typeof part === 'string') return part
    if (!isObj(part)) return ''
    const t = str(part.text)
    const href = str(part.href)
    return part.type === 'text_link' && href && href !== t ? `${t} (${href})` : t
  }).join('')
}

const tgTime = (unix: unknown, iso: unknown): number => {
  const u = Number(str(unix))
  if (str(unix) && Number.isFinite(u)) return u * 1000
  // no zone in `date`: Telegram wrote the exporting machine's local time
  return Date.parse(str(iso))
}

function readTelegram(v: Record<string, unknown>): PlanChannel[] {
  const chats: Record<string, unknown>[] = isObj(v.chats) && Array.isArray(v.chats.list)
    ? (v.chats.list as unknown[]).filter(isObj)
    : [v]
  const out: PlanChannel[] = []
  for (const chat of chats) {
    if (!Array.isArray(chat.messages)) continue
    const messages: PlanMessage[] = []
    let unread = 0
    for (const m of chat.messages as unknown[]) {
      if (!isObj(m) || (m.type !== undefined && m.type !== 'message')) continue
      const key = str(m.id)
      const at = tgTime(m.date_unixtime, m.date)
      if (!key || !validTime(at)) { unread++; continue }
      const lines = [body(tgText(m.text))]
      const file = str(m.file_name) || (str(m.file) && !str(m.file).startsWith('(') ? str(m.file) : '') || str(m.photo)
      if (file && !file.startsWith('(')) lines.push(fileLine(file))
      const who = oneLine(m.from, NAME_MAX) || oneLine(chat.name, NAME_MAX) || 'Telegram'
      const pm: PlanMessage = {
        key, at, name: who,
        by: importedAuthorId('telegram', '', str(m.from_id) || who),
        text: lines.filter(Boolean).join('\n'),
      }
      const re = str(m.reply_to_message_id)
      if (re) pm.reKey = re
      const ed = tgTime(m.edited_unixtime, m.edited)
      if (validTime(ed) && (str(m.edited_unixtime) || str(m.edited))) pm.edited = ed
      messages.push(pm)
    }
    out.push({ name: str(chat.name) || str(chat.type) || 'telegram', messages, unread })
  }
  return out
}

// ───────────────────────────────────────────────────────────────── reading

/**
 * Read an export. Never throws: a file that is not one, or that breaks a
 * bound, is an `{ ok: false }` with a code the UI words and a detail.
 */
export async function readHistory(bytes: Uint8Array, fileName = '', limits: Partial<ImportLimits> = {}): Promise<ReadResult> {
  const L: ImportLimits = { ...LIMITS, ...limits }
  try {
    if (!bytes.length) throw new ImportFail('empty')
    let from: ImportSource
    let channels: PlanChannel[]
    let unsafe = 0
    if (isZip(bytes)) {
      if (bytes.length > L.archive) throw new ImportFail('too-large')
      const zip = openZip(bytes, L)
      unsafe = zip.unsafe
      const names = zip.entries.map((e) => e.name)
      if (names.some((n) => /(^|\/)(channels|users)\.json$/.test(n) || /(^|\/)[^/]+\/\d{4}-\d{2}-\d{2}\.json$/.test(n))) {
        from = 'slack'
        channels = await readSlack(zip)
      } else if (names.some((n) => /(^|\/)result\.json$/.test(n))) {
        from = 'telegram'
        const e = zip.entries.find((x) => /(^|\/)result\.json$/.test(x.name))!
        const v = json(text(await unpack(zip, e)), 'result.json')
        if (!isObj(v)) throw new ImportFail('unknown')
        channels = readTelegram(v)
      } else {
        const txt = zip.entries.find((x) => /\.txt$/i.test(x.name) && x.size < L.unpacked)
        const src = txt ? text(await unpack(zip, txt)) : ''
        if (!txt || !looksLikeWhatsApp(src)) throw new ImportFail('unknown')
        from = 'whatsapp'
        channels = readWhatsApp(src, txt.name === '_chat.txt' || /(^|\/)_chat\.txt$/.test(txt.name) ? fileName : txt.name)
      }
    } else {
      if (bytes.length > L.plain) throw new ImportFail('too-large')
      const src = text(bytes).replace(/^\ufeff/, '')
      const lead = src.trimStart()[0]
      // a WhatsApp chat may start with `[` (iOS): it is tried first
      if (looksLikeWhatsApp(src)) {
        from = 'whatsapp'
        channels = readWhatsApp(src, fileName)
      } else if (lead === '{' || lead === '[') {
        const v = json(src, fileName || 'the file')
        if (isObj(v) && Array.isArray(v.messages) && (isObj(v.channel) || isObj(v.guild))) {
          from = 'discord'
          channels = readDiscord(v)
        } else if (isObj(v) && (Array.isArray(v.messages) || (isObj(v.chats) && Array.isArray(v.chats.list)))) {
          from = 'telegram'
          channels = readTelegram(v)
        } else throw new ImportFail('unknown')
      } else throw new ImportFail('unknown')
    }
    const plan = finish(from, channels, L)
    plan.dropped.unsafe = unsafe
    if (!plan.messages) throw new ImportFail('nothing')
    return { ok: true, plan }
  } catch (err) {
    if (err instanceof ImportFail) return { ok: false, error: { code: err.code, ...(err.detail ? { detail: err.detail } : {}) } }
    return { ok: false, error: { code: 'unknown', detail: String((err as Error)?.message ?? err).slice(0, 200) } }
  }
}

/** Bound what was read: empty messages out, text cut at MAX_TEXT, channels
 *  and messages capped (the oldest messages go), each channel in time order. */
function finish(from: ImportSource, read: PlanChannel[], L: ImportLimits): ImportPlan {
  const dropped: Dropped = { messages: 0, truncated: 0, channels: 0, unsafe: 0, untimed: 0 }
  let channels = read
  if (channels.length > L.channels) {
    for (const c of channels.slice(L.channels)) { dropped.channels++; dropped.messages += c.messages.filter((m) => m.text.trim()).length }
    channels = channels.slice(0, L.channels)
  }
  for (const c of channels) {
    dropped.untimed += c.unread ?? 0
    c.messages = c.messages.filter((m) => m.text.trim())
    for (const m of c.messages) {
      if (m.text.length > MAX_TEXT) { m.text = m.text.slice(0, MAX_TEXT); dropped.truncated++ }
    }
    // stable: messages written in the same millisecond keep the export's order
    c.messages = c.messages.map((m, i) => ({ m, i })).sort((a, b) => a.m.at - b.m.at || a.i - b.i).map((x) => x.m)
  }
  let total = channels.reduce((n, c) => n + c.messages.length, 0)
  if (total > L.messages) {
    // keep the newest L.messages across the import
    const all: Array<{ at: number; c: number; i: number }> = []
    channels.forEach((c, ci) => c.messages.forEach((m, i) => all.push({ at: m.at, c: ci, i })))
    all.sort((a, b) => b.at - a.at || b.c - a.c || b.i - a.i)
    const keep = new Set(all.slice(0, L.messages).map((x) => x.c + ':' + x.i))
    channels.forEach((c, ci) => { c.messages = c.messages.filter((_m, i) => keep.has(ci + ':' + i)) })
    dropped.messages += total - L.messages
    total = L.messages
  }
  channels = channels.filter((c) => c.messages.length)
  const people = new Set<string>()
  for (const c of channels) for (const m of c.messages) people.add(m.by)
  return { from, channels, messages: total, people: people.size, dropped }
}

// ───────────────────────────────────────────────────────────────── applying

/** A channel name free in `taken`: the cleaned name, else `-2`, `-3`… */
export function freeChannelName(name: string, taken: Set<string>, fallback: string): string {
  const base = cleanChannelName(name) || cleanChannelName(fallback) || 'imported'
  if (!taken.has(base)) return base
  for (let n = 2; ; n++) {
    const suffix = '-' + n
    const next = base.slice(0, 40 - suffix.length) + suffix
    if (!taken.has(next)) return next
  }
}

/**
 * Add a read export to the talk: new channels only, each message a new node
 * with its own id, `re` mapped within its channel, `imported` set. Returns
 * what was added. The caller runs it inside one commit.
 */
export function applyImport(doc: TalkDoc, plan: ImportPlan): ImportSummary {
  const taken = new Set(doc.channels.map((c) => c.name))
  const ids: string[] = []
  let count = 0
  for (const pc of plan.channels) {
    const name = freeChannelName(pc.name, taken, plan.from)
    taken.add(name)
    const ch: Channel = { id: uid('c'), name, messages: [] }
    if (pc.topic) ch.topic = pc.topic
    const idOf = new Map<string, string>()
    for (const pm of pc.messages) if (!idOf.has(pm.key)) idOf.set(pm.key, uid('m'))
    const used = new Set<string>()
    for (const pm of pc.messages) {
      let id = idOf.get(pm.key)!
      // a source that repeats a key gets a fresh id for the repeat
      if (used.has(id)) id = uid('m')
      used.add(id)
      const m: Message = { id, by: pm.by, name: pm.name, at: pm.at, text: pm.text }
      const re = pm.reKey !== undefined ? idOf.get(pm.reKey) : undefined
      if (re && re !== id) m.re = re
      if (pm.edited !== undefined && pm.edited !== pm.at) m.edited = pm.edited
      m.imported = { from: plan.from } satisfies ImportMark
      ch.messages.push(m)
    }
    doc.channels.push(ch)
    ids.push(ch.id)
    count += ch.messages.length
  }
  return { from: plan.from, channels: ids.length, messages: count, people: plan.people, dropped: { ...plan.dropped }, channelIds: ids }
}

/** Which source a message was imported from, if it was. Reads a peer's
 *  field: only the four known names count. */
export function importedFrom(m: Message): ImportSource | null {
  const v = (m as { imported?: unknown }).imported
  const f = isObj(v) ? v.from : undefined
  return typeof f === 'string' && Object.hasOwn(SOURCE_NAMES, f) ? f as ImportSource : null
}
