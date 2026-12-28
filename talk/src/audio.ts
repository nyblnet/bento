// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// What a file's bytes say about SOUND, and the little arithmetic a voice
// message needs. No DOM here: scripts/test-talk-voice.ts runs it in node.
//
// WHY AUDIO MAY BE PLAYED WHEN OTHER FILES MAY NOT (files.ts says the rule):
// the bytes go to an <audio> element, from a blob: URL this page makes of its
// own bytes under an audio/* type it chose from the magic below. An <audio>
// element decodes media and nothing else: it builds no document, runs no
// script, follows no link inside the file, and a decoder that does not
// understand the bytes fires `error` and plays nothing. The URL is never put
// in an <a>, a frame, window.open or location, so it is never NAVIGATED to,
// which is the one way a blob: URL could become a document of this origin
// (and audio/* would not be rendered as one even then). So the sniff only
// decides which bytes reach a decoder; it is not what keeps a script from
// running. It is still strict, so a file is shown as what it is: video and
// SVG stay downloads.

/**
 * The audio type these bytes ARE, or null. Magic numbers only, never the
 * name or the type a sender wrote.
 *
 *   EBML 1A45DFA3 whose DocType is "webm"     → audio/webm (a webm VIDEO would
 *                                                pass too, and play as sound;
 *                                                proving "audio-only" means
 *                                                walking the tracks, and a
 *                                                wrong guess here is harmless)
 *   "OggS"                                     → audio/ogg
 *   ....ftyp with an M4A/M4B brand             → audio/mp4 (major or compatible
 *                                                brand)
 *   ....ftyp of any other brand whose movie    → audio/mp4 (what a browser's
 *     box has tracks, every one of them sound     MediaRecorder writes for
 *     (hdlr 'soun')                               audio/mp4: brand isom)
 *                                                a generic MP4 with a video
 *                                                track, or whose moov is not
 *                                                found, is video: no
 *   "ID3", or an MPEG-1/2 layer III frame sync → audio/mpeg
 *   "RIFF"....“WAVE”                           → audio/wav
 */
export function audioType(b: Uint8Array): string | null {
  const at = (i: number, s: string): boolean => i + s.length <= b.length && [...s].every((c, j) => b[i + j] === c.charCodeAt(0))
  if (b.length < 12) return null
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return ebmlDocType(b) === 'webm' ? 'audio/webm' : null
  if (at(0, 'OggS')) return 'audio/ogg'
  if (at(4, 'ftyp')) return m4aBrand(b) || soundOnly(b) ? 'audio/mp4' : null
  if (at(0, 'RIFF') && at(8, 'WAVE')) return 'audio/wav'
  if (at(0, 'ID3') && b[3] >= 2 && b[3] <= 4) return 'audio/mpeg'
  if (mp3Frame(b)) return 'audio/mpeg'
  return null
}

/** Read the EBML header's DocType string. The header is a handful of small
 *  elements; we walk them properly (id, then a size in EBML's varint) rather
 *  than search for the bytes, so a "webm" elsewhere does not count. */
function ebmlDocType(b: Uint8Array): string | null {
  let i = 4
  const head = vint(b, i)
  if (!head) return null
  i += head.len
  const end = Math.min(b.length, i + head.value)
  while (i < end) {
    // element ids in the EBML header are 1 or 2 bytes (0x42xx, 0xEC void)
    let id: number
    if (b[i] >= 0x80) { id = b[i]; i += 1 }
    else if (b[i] >= 0x40 && i + 1 < end) { id = (b[i] << 8) | b[i + 1]; i += 2 }
    else return null
    const size = vint(b, i)
    if (!size) return null
    i += size.len
    if (i + size.value > end) return null
    if (id === 0x4282) {
      if (size.value > 16) return null
      return String.fromCharCode(...b.subarray(i, i + size.value)).replace(/\0+$/, '')
    }
    i += size.value
  }
  return null
}

/** An EBML variable-length integer at `i`: its value and how many bytes. */
function vint(b: Uint8Array, i: number): { value: number; len: number } | null {
  if (i >= b.length) return null
  const first = b[i]
  let len = 1
  while (len <= 8 && !(first & (0x80 >> (len - 1)))) len++
  if (len > 8 || i + len > b.length) return null
  let value = first & (0xff >> len)
  for (let k = 1; k < len; k++) value = value * 256 + b[i + k]
  return { value, len }
}

const M4A = ['M4A ', 'M4B ']

/** An ISO media file whose major brand, or one of its compatible brands, is
 *  an audio-only one. The ftyp box's own size bounds the list. */
function m4aBrand(b: Uint8Array): boolean {
  const size = ((b[0] << 24) >>> 0) + (b[1] << 16) + (b[2] << 8) + b[3]
  if (size < 16 || size > 256) return false
  const brand = (i: number): string => String.fromCharCode(...b.subarray(i, i + 4))
  if (M4A.includes(brand(8))) return true
  for (let i = 16; i + 4 <= Math.min(size, b.length); i += 4) if (M4A.includes(brand(i))) return true
  return false
}

/** The boxes directly inside bytes [from, to): type and content range. A
 *  box that does not fit ends the walk. */
function* boxes(b: Uint8Array, from: number, to: number): Generator<{ type: string; start: number; end: number }> {
  let i = from
  while (i + 8 <= to) {
    let size = ((b[i] << 24) >>> 0) + (b[i + 1] << 16) + (b[i + 2] << 8) + b[i + 3]
    const type = String.fromCharCode(...b.subarray(i + 4, i + 8))
    let head = 8
    if (size === 1) {
      if (i + 16 > to) return
      const hi = ((b[i + 8] << 24) >>> 0) + (b[i + 9] << 16) + (b[i + 10] << 8) + b[i + 11]
      const lo = ((b[i + 12] << 24) >>> 0) + (b[i + 13] << 16) + (b[i + 14] << 8) + b[i + 15]
      size = hi * 2 ** 32 + lo
      head = 16
    } else if (size === 0) size = to - i
    if (size < head || i + size > to) return
    yield { type, start: i + head, end: i + size }
    i += size
  }
}

/** An ISO media file whose movie has at least one track and only sound
 *  tracks: moov → trak → mdia → hdlr, handler type 'soun'. */
function soundOnly(b: Uint8Array): boolean {
  const moov = [...boxes(b, 0, b.length)].find((x) => x.type === 'moov')
  if (!moov) return false
  let tracks = 0
  for (const trak of boxes(b, moov.start, moov.end)) {
    if (trak.type !== 'trak') continue
    tracks++
    const mdia = [...boxes(b, trak.start, trak.end)].find((x) => x.type === 'mdia')
    const hdlr = mdia && [...boxes(b, mdia.start, mdia.end)].find((x) => x.type === 'hdlr')
    // full box: version and flags (4), pre_defined (4), then handler_type
    if (!hdlr || hdlr.start + 12 > hdlr.end) return false
    if (String.fromCharCode(...b.subarray(hdlr.start + 8, hdlr.start + 12)) !== 'soun') return false
  }
  return tracks > 0
}

/** An MPEG audio layer III frame header at the start: 11 sync bits, a real
 *  version, layer III, and a bitrate and sample rate that are not reserved. */
function mp3Frame(b: Uint8Array): boolean {
  if (b[0] !== 0xff || (b[1] & 0xe0) !== 0xe0) return false
  const version = (b[1] >> 3) & 3   // 01 is reserved
  const layer = (b[1] >> 1) & 3     // 01 is layer III
  const rate = b[2] >> 4            // 0000 free, 1111 bad
  const freq = (b[2] >> 2) & 3      // 11 reserved
  return version !== 1 && layer === 1 && rate !== 0 && rate !== 15 && freq !== 3
}

/** The longest voice message a composer records. */
export const MAX_VOICE_MS = 5 * 60_000

/** What a recorder is asked to write, in order of preference. */
export const VOICE_TYPES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'] as const

/** The first of VOICE_TYPES `supported` says yes to, or null. */
export function voiceType(supported: (type: string) => boolean): string | null {
  for (const type of VOICE_TYPES) {
    try { if (supported(type)) return type } catch { /* a browser that throws says no */ }
  }
  return null
}

/** The file a recording is sent as. The name is the same in every interface
 *  language, as a camera's is: it is the sender's content, not chrome. */
export function voiceFileName(type: string, when: Date): string {
  const p = (n: number): string => String(n).padStart(2, '0')
  const stamp = `${when.getFullYear()}-${p(when.getMonth() + 1)}-${p(when.getDate())} ${p(when.getHours())}.${p(when.getMinutes())}.${p(when.getSeconds())}`
  return `Voice message ${stamp}.${type.startsWith('audio/mp4') ? 'm4a' : 'webm'}`
}

/** m:ss, or h:mm:ss. Anything that is not a finite, non-negative number of
 *  seconds (an unknown duration) is "–:––". */
export function clock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '–:––'
  const s = Math.floor(seconds)
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const ss = String(s % 60).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`
}

/** The playback speeds the player cycles through. */
export const RATES = [1, 1.5, 2] as const

/** The speed after `rate`. */
export const nextRate = (rate: number): number => RATES[(RATES.indexOf(rate as (typeof RATES)[number]) + 1) % RATES.length]

/** A recorder's level meter, 0..1, from an analyser's time-domain bytes
 *  (128 is silence): the RMS, scaled so speech fills most of the bar. */
export function levelOf(samples: Uint8Array): number {
  if (!samples.length) return 0
  let sum = 0
  for (const v of samples) { const x = (v - 128) / 128; sum += x * x }
  return Math.min(1, Math.sqrt(sum / samples.length) * 3)
}
