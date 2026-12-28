// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Voice messages: a microphone button in each composer, and a player for a
// message's audio files.
//
// RECORDING. The mic button asks for the microphone (getUserMedia), records
// with MediaRecorder (webm/opus where the browser can, else mp4), and shows a
// clock and a level meter while it runs. The mic button again, now "Send",
// stops and sends; × or Esc throws the recording away. At five minutes, or
// near the file limit, it stops and sends by itself. What it sends is an
// ordinary file through the composer's own attach path: the same limits, the
// same asset pool and content hash, the same blob offload when live, the same
// encryption in a sealed talk. Nothing about a recording is new to the format.
// Nothing is recorded or kept anywhere else: the stream's tracks are stopped
// the moment the recording ends, sent or not.
//
// PLAYING. See the note at the top of audio.ts for why audio may be played
// at all. One <audio> element per pool entry, NOT in the DOM, outlives the
// rows that show it: a row is rebuilt whenever a reaction or an edit lands,
// and a voice message must not stop because somebody reacted to it. When no
// row showing it is on screen any more, it pauses. Its blob: URL is the one
// files.ts made and revokes; files.ts calls dropPlayer() first.
//
// A file's name is a peer's text: textContent, like everything in talk.

import { t } from './i18n.ts'
import { MAX_FILE_BYTES } from './model.ts'
import { MAX_VOICE_MS, clock, levelOf, nextRate, voiceFileName, voiceType } from './audio.ts'

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] => {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (text) n.textContent = text
  return n
}

const MIC = '<svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true"><rect x="7" y="2.5" width="6" height="10" rx="3" stroke="currentColor" stroke-width="1.6" fill="none"/><path d="M4.5 9.5a5.5 5.5 0 0011 0M10 15v2.5" stroke="currentColor" stroke-width="1.6" fill="none" stroke-linecap="round"/></svg>'
const PLAY = '<svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true"><path d="M6 4l10 6-10 6z" fill="currentColor"/></svg>'
const PAUSE = '<svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true"><path d="M5.5 4h3v12h-3zM11.5 4h3v12h-3z" fill="currentColor"/></svg>'
const STOP = '<svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true"><path d="M3 10l14-6-5 14-3-6-6-2z" fill="currentColor"/></svg>'

// ─────────────────────────────────────────────────────────────── recording

export interface VoiceHost {
  /** Queue the recording in this composer. True: it is queued. */
  attach: (file: File) => Promise<boolean>
  /** Send this composer's message (the recording, and any text typed). */
  send: () => void
  /** One sentence in the bar's status line. */
  say: (text: string) => void
  /** False in a copy that cannot write: no recording starts. */
  canWrite: () => boolean
  /** What this composer is writing to now (a channel, a thread), or null
   *  when it is not in use (a closed thread). A recording belongs to where it
   *  began: when this changes, it is thrown away and the microphone let go,
   *  so it is neither sent somewhere else nor left listening out of sight. */
  where: () => string | null
}

/** Every mic button, so a language change can re-say them. */
const mics = new Set<() => void>()

/** Re-say every mic button's tip (the reader changed language). */
export function labelVoice(): void { for (const label of mics) label() }

/** Why recording cannot start, as the sentence to show. */
function refusal(e: unknown): string {
  const name = (e as { name?: string } | null)?.name ?? ''
  if (name === 'NotAllowedError' || name === 'SecurityError') return t('Microphone access was refused. Allow it for this file in the browser’s site settings to record.')
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return t('No microphone was found.')
  if (name === 'NotReadableError' || name === 'AbortError') return t('The microphone is in use by another program, or could not be started.')
  return t('The microphone could not be started.')
}

/** Give a composer its microphone. It goes just before the Send button. */
export function wireVoice(form: HTMLFormElement, host: VoiceHost): void {
  const mic = el('button', 'tk-btn tk-icon tk-mic')
  mic.type = 'button'
  mic.innerHTML = MIC // a constant
  const strip = el('div', 'tk-rec')
  strip.hidden = true
  const dot = strip.appendChild(el('span', 'tk-rec-dot'))
  dot.setAttribute('aria-hidden', 'true')
  const time = strip.appendChild(el('span', 'tk-rec-time', '0:00'))
  const meter = strip.appendChild(el('span', 'tk-rec-meter'))
  const fill = meter.appendChild(el('span', 'tk-rec-fill'))
  const cancel = strip.appendChild(el('button', 'tk-btn tk-icon tk-rec-cancel', '×'))
  cancel.type = 'button'
  const submit = form.querySelector('button[type="submit"]')
  form.insertBefore(strip, submit)
  form.insertBefore(mic, submit)

  let rec: Recording | null = null
  /** where the recording in hand began */
  let began: string | null = null
  const moved = (): boolean => !host.canWrite() || host.where() === null || host.where() !== began
  const label = (): void => {
    mic.title = rec ? t('Send voice message') : t('Record a voice message')
    mic.setAttribute('aria-label', mic.title)
    mic.setAttribute('aria-pressed', String(!!rec))
    cancel.title = t('Discard recording')
    cancel.setAttribute('aria-label', cancel.title)
    meter.setAttribute('aria-label', t('Recording level'))
    time.setAttribute('aria-label', t('Recording time'))
  }
  mics.add(label)
  label()

  const show = (on: boolean): void => {
    form.classList.toggle('tk-recording', on)
    strip.hidden = !on
    mic.innerHTML = on ? STOP : MIC // constants
    mic.classList.toggle('tk-primary', on)
    label()
  }
  const end = (): void => { rec = null; show(false) }

  const finish = async (): Promise<void> => {
    const r = rec
    if (!r) return
    if (moved()) { discard(false); return }
    end()
    const file = await r.stop()
    if (!file) { host.say(t('Nothing was recorded.')); return }
    if (await host.attach(file)) host.send()
  }
  /** `focus`: false when the reader has gone elsewhere (another channel, a
   *  closed thread), where taking the focus back would be a surprise. */
  const discard = (focus = true): void => {
    const r = rec
    if (!r) return
    end()
    r.cancel()
    host.say(t('Recording discarded.'))
    if (focus) mic.focus()
  }

  mic.onclick = async () => {
    if (rec) { void finish(); return }
    if (!host.canWrite() || host.where() === null || mic.dataset.busy) return
    mic.dataset.busy = '1'
    const at = host.where()
    try {
      const r = await startRecording({
        tick: (ms, level) => {
          // the reader went to another channel or closed the thread
          if (rec === r && moved()) { discard(false); return }
          time.textContent = clock(ms / 1000)
          fill.style.width = Math.round(level * 100) + '%' // a block: see styles.css
        },
        full: () => { if (rec === r) void finish() },
      })
      if (typeof r === 'string') { host.say(r); return }
      // the permission prompt took long enough for the reader to move on
      if (!host.canWrite() || host.where() !== at) { r.cancel(); return }
      began = at
      rec = r
      time.textContent = '0:00'
      fill.style.width = '0%'
      show(true)
      mic.focus()
    } finally { delete mic.dataset.busy }
  }
  cancel.onclick = () => discard()
  form.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && rec) { e.preventDefault(); e.stopPropagation(); discard() }
  })
}

interface Recording {
  /** Stop, and the file it made (null: nothing came). */
  stop: () => Promise<File | null>
  /** Stop and keep nothing. */
  cancel: () => void
}

/** Start the microphone and a recorder. A string: why it could not. */
async function startRecording(on: { tick: (ms: number, level: number) => void; full: () => void }): Promise<Recording | string> {
  const MR = (globalThis as { MediaRecorder?: typeof MediaRecorder }).MediaRecorder
  const type = MR ? voiceType((x) => MR.isTypeSupported(x)) : null
  if (!MR || !type || !navigator.mediaDevices?.getUserMedia) return t('This browser cannot record audio.')
  let stream: MediaStream
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }) } catch (e) { return refusal(e) }

  let recorder: MediaRecorder
  // about 0.25 MB a minute: five minutes is far inside the file limit
  try { recorder = new MR(stream, { mimeType: type, audioBitsPerSecond: 32_000 }) } catch {
    for (const tr of stream.getTracks()) tr.stop()
    return t('This browser cannot record audio.')
  }
  const chunks: Blob[] = []
  let bytes = 0
  let fullSaid = false
  recorder.ondataavailable = (e) => {
    if (!e.data.size) return
    chunks.push(e.data)
    bytes += e.data.size
    // leave room for the last chunk: stop well before the file limit
    if (bytes > MAX_FILE_BYTES - 512 * 1024 && !fullSaid) { fullSaid = true; on.full() }
  }

  // the level meter: an analyser on the same stream, read each frame
  let audio: AudioContext | null = null
  let analyser: AnalyserNode | null = null
  try {
    audio = new AudioContext()
    analyser = audio.createAnalyser()
    analyser.fftSize = 512
    audio.createMediaStreamSource(stream).connect(analyser)
  } catch { analyser = null }
  const samples = new Uint8Array(analyser?.fftSize ?? 0)
  const began = performance.now()
  let level = 0
  let frame = 0
  const meter = (): void => {
    if (analyser) { analyser.getByteTimeDomainData(samples); level = levelOf(samples) }
    frame = requestAnimationFrame(meter)
  }
  frame = requestAnimationFrame(meter)
  // the clock runs on a timer, not on frames: a hidden tab still counts, and
  // still stops at the limit
  const clockTimer = window.setInterval(() => {
    const ms = performance.now() - began
    on.tick(ms, level)
    if (ms >= MAX_VOICE_MS && !fullSaid) { fullSaid = true; on.full() }
  }, 200)

  const release = (): void => {
    window.clearInterval(clockTimer)
    cancelAnimationFrame(frame)
    for (const tr of stream.getTracks()) tr.stop()
    void audio?.close().catch(() => {})
  }
  recorder.start(1000)
  return {
    stop: () => new Promise<File | null>((resolve) => {
      recorder.onstop = () => {
        release()
        if (!bytes) { resolve(null); return }
        const base = type.split(';')[0]
        resolve(new File(chunks, voiceFileName(type, new Date()), { type: base }))
      }
      try { recorder.stop() } catch { release(); resolve(null) }
    }),
    cancel: () => {
      recorder.ondataavailable = null
      recorder.onstop = null
      chunks.length = 0
      try { recorder.stop() } catch { /* already stopped */ }
      release()
    },
  }
}

// ─────────────────────────────────────────────────────────────── playing

interface Player {
  audio: HTMLAudioElement
  /** the rows that show this player's controls, each with what unhooks its
   *  listeners from the shared <audio> */
  views: Map<HTMLElement, AbortController>
  /** the length, once known: a recorded webm does not say it up front */
  duration: number
  /** looking for that length: currentTime means nothing meanwhile */
  probing: boolean
}
const players = new Map<string, Player>()

/** Stop and forget the player of a blob: URL that is about to be revoked. */
export function dropPlayer(url: string): void {
  const p = players.get(url)
  if (!p) return
  p.audio.pause()
  p.audio.removeAttribute('src')
  p.audio.load()
  players.delete(url)
}

function playerFor(url: string): Player {
  let p = players.get(url)
  if (p) return p
  const audio = new Audio()
  audio.preload = 'metadata'
  audio.src = url // a blob: of our own bytes, typed audio/* by what they are
  p = { audio, views: new Map(), duration: NaN, probing: false }
  const self = p
  // A webm a browser recorded has no duration in its header (it was written
  // as a stream). Seeking far past the end makes the browser find it.
  audio.addEventListener('loadedmetadata', () => {
    if (Number.isFinite(audio.duration)) { self.duration = audio.duration; return }
    const found = (): void => {
      if (!Number.isFinite(audio.duration)) return
      audio.removeEventListener('durationchange', found)
      self.duration = audio.duration
      self.probing = false
      audio.currentTime = 0
    }
    audio.addEventListener('durationchange', found)
    self.probing = true
    audio.currentTime = 1e7
  })
  // one voice at a time, as in every messenger
  audio.addEventListener('play', () => { for (const q of players.values()) if (q !== self) q.audio.pause() })
  players.set(url, p)
  return p
}

/**
 * A message's audio file: play/pause, a scrubber, the time, the speed, and
 * Download. `url` is the blob: URL files.ts made for these bytes.
 */
export function voicePlayer(url: string, name: string, sub: string, save: () => void): HTMLElement {
  const p = playerFor(url)
  const { audio } = p
  const row = el('div', 'tk-file tk-voice')
  row.setAttribute('role', 'group')
  row.setAttribute('aria-label', t('Voice message {name}', { name }))
  const play = row.appendChild(el('button', 'tk-btn tk-icon tk-voice-play'))
  play.type = 'button'
  const mid = row.appendChild(el('div', 'tk-voice-mid'))
  const seek = mid.appendChild(el('input', 'tk-voice-seek'))
  seek.type = 'range'
  seek.min = '0'
  seek.step = '0.01'
  seek.setAttribute('aria-label', t('Position'))
  const words = mid.appendChild(el('div', 'tk-voice-words'))
  const time = words.appendChild(el('span', 'tk-voice-time'))
  words.appendChild(el('span', 'tk-file-sub tk-voice-name', name + ' · ' + sub))
  const rate = row.appendChild(el('button', 'tk-btn tk-voice-rate'))
  rate.type = 'button'
  rate.setAttribute('aria-label', t('Playback speed'))
  rate.title = t('Playback speed')
  const dl = row.appendChild(el('button', 'tk-btn', t('Download')))
  dl.type = 'button'
  dl.setAttribute('aria-label', t('Download {name}', { name }))
  dl.onclick = save

  const broken = (): void => { time.textContent = t('This audio cannot be played here.'); play.disabled = true }
  const paint = (): void => {
    if (audio.error) { broken(); return }
    const dur = p.probing ? NaN : Number.isFinite(audio.duration) ? audio.duration : p.duration
    const at = p.probing ? 0 : audio.currentTime
    const playing = !audio.paused && !audio.ended
    play.innerHTML = playing ? PAUSE : PLAY // constants
    play.title = playing ? t('Pause') : t('Play')
    play.setAttribute('aria-label', play.title)
    seek.max = String(Number.isFinite(dur) ? dur : 0)
    seek.disabled = !Number.isFinite(dur)
    if (document.activeElement !== seek || !seek.dataset.drag) seek.value = String(Math.min(at, Number.isFinite(dur) ? dur : 0))
    time.textContent = playing || at > 0 ? clock(at) + ' / ' + clock(dur) : clock(dur)
    rate.textContent = audio.playbackRate + '×'
    row.classList.toggle('tk-playing', playing)
  }
  // Rows a rebuild replaced are unhooked here as well as on the next event:
  // a paused player fires none, and a row rebuilt on every reaction or
  // channel switch must not leave its listeners (and itself) behind.
  const prune = (): void => { for (const [v, c] of p.views) if (!v.isConnected) { c.abort(); p.views.delete(v) } }
  prune()
  const ctl = new AbortController()
  p.views.set(row, ctl)
  const on = (): void => {
    if (row.isConnected) { paint(); return }
    // this row left the screen: forget it; if no row is left, stop talking
    prune()
    ctl.abort()
    p.views.delete(row)
    if (!p.views.size && !audio.paused) audio.pause()
  }
  for (const ev of ['play', 'pause', 'ended', 'timeupdate', 'durationchange', 'loadedmetadata', 'ratechange', 'emptied']) {
    audio.addEventListener(ev, on, { signal: ctl.signal })
  }
  audio.addEventListener('error', broken, { signal: ctl.signal })

  play.onclick = () => {
    if (audio.paused || audio.ended) {
      if (audio.ended) audio.currentTime = 0
      void audio.play().catch(() => { time.textContent = t('This audio cannot be played here.') })
    } else audio.pause()
  }
  seek.oninput = () => { seek.dataset.drag = '1'; audio.currentTime = Number(seek.value) }
  seek.onchange = () => { delete seek.dataset.drag }
  rate.onclick = () => { audio.playbackRate = nextRate(audio.playbackRate); paint() }
  paint()
  return row
}
