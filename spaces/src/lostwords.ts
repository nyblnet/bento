// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// WORDS OF MINE IN A LINE SOMEBODY ELSE DELETED, WHO HAD NOT SEEN THEM.
//
// The deletion stands. With the caret still in that line, what was written
// there is kept as a line of its own (editor.ts lineGone). Without it the words
// were gone and nothing said so: two people, one of them offline, one writes in
// a line and goes on to the next, the other deletes the first or joins it to
// the line above.
//
// Which of my words the other had seen is not in what they send. So this errs
// on one side: words that MAY not have been seen are shown to the person who
// wrote them, who puts them back with one click or lets them go. Told once too
// often costs a glance.
//
// Every letter has its writer and the engine's clock. `since` answers from which
// clock on my words may be unknown to whoever sent a change:
//   · somebody who has been here all along: the last seconds;
//   · somebody who just came, came back, or is not here at all (what the relay
//     kept for me): from where they left, else all this window wrote, and what I
//     wrote in earlier windows of this file in the last two weeks. They may have
//     been on a plane while I wrote, saved and closed;
//   · anybody, while I come back from being cut off myself: from there on.

/** A writer, the clock from which on their words count, and when they last wrote (ms). */
export interface Since { a: string; c: number; t?: number }

/** How long after a return what arrives may still be from before it. */
export const SETTLE_MS = 20_000
/** …and how long somebody who came is new: what they did elsewhere is sent at once. */
const FRESH_MS = 8000
const RECENT_MS = 10_000
const SILENT_MS = 8000
const KEEP_MS = 100_000
const REMEMBER_MS = 14 * 86_400_000

export class Unseen {
  private away: number | null
  private backAt = 0
  private left = new Map<string, number>()
  private here = new Map<string, { c: number; at: number; heard: number }>()
  private marks: Array<{ t: number; c: number }> = []
  readonly actor: string
  private readonly boot: number
  private readonly old: Since[]
  constructor(actor: string, boot: number, old: Since[] = []) { this.actor = actor; this.boot = boot; this.old = old; this.away = boot }

  /** The connection came or went. */
  link(open: boolean, clock: number, t: number): void {
    this.tick(clock, t)
    if (open) { if (this.away !== null && !this.backAt) this.backAt = t; return }
    this.away ??= clock
    this.backAt = 0
  }
  /** Who is here, and when each was last heard. The engine keeps somebody who went without a word for 75 s; a beat comes
   *  every 5, so whoever is silent for longer than one and a half has gone. */
  peers(list: Iterable<{ actor: string; at: number }>, clock: number, t: number): void {
    this.tick(clock, t)
    const now = new Map([...list].filter((p) => t - p.at < SILENT_MS).map((p) => [p.actor, p.at]))
    for (const [id, h] of this.here) if (!now.has(id)) { this.here.delete(id); this.left.set(id, this.clockAt(h.heard)) }
    for (const [id, at] of now) {
      const h = this.here.get(id)
      if (h) h.heard = at
      else this.here.set(id, { c: this.left.get(id) ?? this.boot, at: t, heard: at })
    }
  }
  private clockAt(t: number): number {
    let c = this.marks[0]?.c ?? this.boot
    for (const m of this.marks) if (m.t <= t) c = m.c
    return c
  }
  private tick(clock: number, t: number): void {
    const last = this.marks[this.marks.length - 1]
    if (!last || t - last.t > 500) this.marks.push({ t, c: clock })
    while (this.marks.length > 1 && t - this.marks[0].t > KEEP_MS) this.marks.shift()
    if (this.backAt && t - this.backAt > SETTLE_MS) { this.away = null; this.backAt = 0 }
  }
  /** `by`: whose change arrives; none for a whole copy somebody brings. */
  since(by: string | undefined, clock: number, t: number): Since[] {
    this.tick(clock, t)
    const recent = this.marks.find((m) => t - m.t <= RECENT_MS)?.c ?? clock
    const p = by === undefined ? undefined : this.here.get(by)
    if (p && t - p.at >= (this.backAt ? SETTLE_MS : FRESH_MS)) return [{ a: this.actor, c: recent }]
    const c = Math.min(recent, p?.c ?? (by !== undefined ? this.left.get(by) : undefined) ?? this.boot, this.away ?? Infinity)
    return [{ a: this.actor, c }, ...this.old]
  }
  /** What the next window of this file has to know: who wrote here, from which clock on. */
  keep(clock: number, t: number): Since[] {
    return soundAway([...this.old, ...(clock > this.boot ? [{ a: this.actor, c: this.boot, t }] : [])], t)
  }
}

const MOST = 20
/** What a file says, taken only as what this app writes: a short name, a clock, a day that is not to come; the last twenty, for
 *  two weeks. What is anything else is dropped. */
export function soundAway(v: unknown, now: number): Since[] {
  if (!Array.isArray(v)) return []
  const out: Since[] = []
  for (const x of v.slice(-MOST) as Array<Partial<Since> | null>) {
    if (typeof x?.a !== 'string' || !/^[\w-]{1,40}$/.test(x.a) || !Number.isSafeInteger(x.c) || x.c! < 0) continue
    const t = typeof x.t === 'number' && x.t <= now ? x.t : now
    if (now - t < REMEMBER_MS) out.push({ a: x.a, c: x.c!, t })
  }
  return out
}

/** The mark in the file, beside the sync state it belongs to: `collab.away`. A copy for somebody else never has it: the kernel's
 *  copy table takes over only what it knows of `collab`. */
export function takeAway(doc: { collab?: unknown }, now = Date.now()): Since[] {
  const c = doc.collab as { away?: unknown } | undefined
  const v = c?.away
  if (c) delete c.away
  return soundAway(v, now)
}
export function putAway(doc: { collab?: unknown }, list: Since[]): void {
  const c = doc.collab as { away?: Since[] } | undefined
  if (!c) return
  if (list.length) c.away = list; else delete c.away
}

/** A line of mine as it was just before a change arrived. */
export interface Mine {
  page: string
  pageTitle: string
  id: string
  json: string
  /** what I wrote in it, as inline html; null: the line goes as a whole (a new one, a table, a picture, code) */
  words: string | null
  /** the lines above it, nearest first */
  prev: string[]
  /** how often its words stood in the space before they went: as soon as they do again, there is nothing to offer */
  need?: number
}

const plain = (html: string): string => html.replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim()

/** All that a line says: its text or cells, a caption or a card's words, the remarks on it. */
export function sayOf(json: string): string {
  const b = JSON.parse(json) as Record<string, unknown>
  const own = Array.isArray(b.rows) ? b.rows.flat().map(String).join(' ') : String(b.html ?? '') || String(b.value ?? '')
  const more = ['title', 'desc', 'caption', 'alt', 'url'].map((k) => b[k]).filter((x): x is string => typeof x === 'string' && x !== own)
  const said = (Array.isArray(b.comments) ? b.comments : []).flatMap((c: { text?: unknown; replies?: Array<{ text?: unknown }> }) => [c?.text, ...(Array.isArray(c?.replies) ? c.replies.map((r) => r?.text) : [])]).filter((x): x is string => typeof x === 'string')
  // remarks are plain text: a < in one is no tag
  return [plain([own, ...more].join(' ')), ...said].join(' ').trim()
}
export const saidIn = (m: Mine): string => (m.words === null ? sayOf(m.json) : plain(m.words))

/** How often `words` stands in these texts. */
export function times(words: string, texts: readonly string[]): number {
  let n = 0
  if (words) for (const x of texts) for (let i = x.indexOf(words); i >= 0; i = x.indexOf(words, i + words.length)) n++
  return n
}
