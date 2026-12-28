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
//   · I was not connected: from where I lost the connection. What an earlier
//     window wrote offline into this file counts too: the file says which
//     writer, from which clock on.
//   · they were not here: from where they left, or from the start.
//   · both here: the last seconds.

/** A writer, and the clock from which on their words count. */
export interface Since { a: string; c: number }

/** How long after a return what arrives may still be from before it. */
export const SETTLE_MS = 20_000
const RECENT_MS = 10_000
const SILENT_MS = 8000
const KEEP_MS = 100_000

export class Unseen {
  private away: number | null
  private backAt = 0
  private left = new Map<string, number>()
  private here = new Map<string, { c: number; at: number; heard: number }>()
  private marks: Array<{ t: number; c: number }> = []
  constructor(readonly actor: string, private readonly boot: number, private old: Since[] = []) { this.away = boot }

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
    if (this.backAt && t - this.backAt > SETTLE_MS) { this.away = null; this.backAt = 0; this.old = [] }
  }
  /** `by`: whose change arrives; none for a whole copy somebody brings. */
  since(by: string | undefined, clock: number, t: number): Since[] {
    this.tick(clock, t)
    let c = this.marks.find((m) => t - m.t <= RECENT_MS)?.c ?? clock
    const p = by === undefined ? undefined : this.here.get(by)
    if (!p) c = Math.min(c, (by !== undefined ? this.left.get(by) : undefined) ?? this.boot)
    else if (t - p.at < SETTLE_MS) c = Math.min(c, p.c)
    if (this.away !== null) c = Math.min(c, this.away)
    return [{ a: this.actor, c }, ...this.old]
  }
  /** What the next window of this file has to know: nothing, once all of it arrived. */
  keep(clock: number, t: number): Since[] {
    this.tick(clock, t)
    return this.away === null ? [] : [...this.old, ...(clock > this.away ? [{ a: this.actor, c: this.away }] : [])].slice(-20)
  }
}

/** The mark in the file, beside the sync state it belongs to: `collab.away`. A copy for somebody else never has it: the kernel's
 *  copy table takes over only what it knows of `collab`. */
export function takeAway(doc: { collab?: unknown }): Since[] {
  const c = doc.collab as { away?: unknown } | undefined
  const v = c?.away
  if (c) delete c.away
  return Array.isArray(v) ? v.filter((x): x is Since => typeof x?.a === 'string' && typeof x.c === 'number').slice(-20).map((x) => ({ a: x.a, c: x.c })) : []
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
  /** what I wrote in it, as inline html; null: the line as a whole is what I wrote (a new one, a table) */
  words: string | null
  /** the lines above it, nearest first */
  prev: string[]
}

/** The words to look at: of a text its letters, of anything else what it says. */
export function saidIn(m: Mine): string {
  const b = JSON.parse(m.json) as { html?: unknown; rows?: unknown }
  const html = m.words ?? (Array.isArray(b.rows) ? b.rows.flat().join(' ') : String(b.html ?? ''))
  return html.replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim()
}
