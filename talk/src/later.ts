// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Saved messages, reminders and message links: the rules, with no DOM.
// saved.ts puts them on screen; scripts/test-talk-saved.ts holds them.
//
// All of it is the READER's, like a read mark or a mute (viewer.ts): kept in
// this browser by docId, never in the document, and nobody else is told. What
// is kept is message ids and times only, never a message's text, so a sealed
// talk leaves nothing readable in the browser's storage through it.
//
// What comes back from storage is treated as untrusted: another build, a
// hand edit or a damaged profile may have written it. `cleanSaved` keeps only
// well-formed entries and never lets an id reach an object's prototype.

/** Put `vars` into a translated template in ONE pass, so a value is never
 *  read as a placeholder: a peer named "{text}" stays "{text}", rather than
 *  becoming the message's words, which the kernel's t(), replacing one name
 *  after another, would do when two or more values come from other people. */
export function fillOnce(template: string, vars: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (all, k: string) => (Object.hasOwn(vars, k) ? vars[k] : all))
}

/** The ids a `#m=` link may carry. Minted ids are `m` and 14 base-36 digits,
 *  the starter's are `m-starter-N`; a message with any other id (an older or
 *  hand-made file) is not offered a link. Nothing else in a hash is read. */
const LINK_ID = /^[A-Za-z0-9_-]{1,64}$/

export const linkable = (id: string): boolean => LINK_ID.test(id)

/** The link to a message: a fragment, because a file does not know its own
 *  address on somebody else's disk. Null for an id a link cannot carry. */
export const linkFor = (id: string): string | null => (linkable(id) ? '#m=' + id : null)

/** The message id a location hash names, or null. Strict: exactly `#m=<id>`. */
export function idFromHash(hash: string): string | null {
  const m = /^#m=([A-Za-z0-9_-]{1,64})$/.exec(hash)
  return m ? m[1] : null
}

/** One saved message: when it was saved, and when to remind, if asked. */
export interface SavedItem { at: number; remind?: number }
/** Message id → item. A prototype-less object, so no id is a special key. */
export type SavedMap = Record<string, SavedItem>

/** How many messages one reader keeps saved in one talk. */
export const MAX_SAVED = 500
/** The longest id kept (a message id from a file is any string). */
const MAX_ID = 200

const empty = (): SavedMap => Object.create(null) as SavedMap
const time = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x) && x >= 0

/** What storage held, made safe to use: only well-formed entries, at most
 *  MAX_SAVED of them (the newest saved kept). */
export function cleanSaved(raw: unknown): SavedMap {
  const out = empty()
  const items = raw && typeof raw === 'object' ? (raw as { items?: unknown }).items : undefined
  if (!items || typeof items !== 'object' || Array.isArray(items)) return out
  const ok: Array<[string, SavedItem]> = []
  for (const [id, v] of Object.entries(items as Record<string, unknown>)) {
    if (!id || id.length > MAX_ID || !v || typeof v !== 'object') continue
    const { at, remind } = v as { at?: unknown; remind?: unknown }
    if (!time(at)) continue
    ok.push([id, time(remind) ? { at, remind } : { at }])
  }
  ok.sort((a, b) => b[1].at - a[1].at)
  for (const [id, item] of ok.slice(0, MAX_SAVED)) out[id] = item
  return out
}

/** The shape written to storage. */
export const savedJson = (s: SavedMap): { v: 1; items: SavedMap } => ({ v: 1, items: s })

export const isSaved = (s: SavedMap, id: string): boolean => Object.hasOwn(s, id)

/** Save or unsave. Unsaving drops its reminder too. 'full' when there is no
 *  room for another. */
export function toggleSaved(s: SavedMap, id: string, now: number): 'saved' | 'unsaved' | 'full' {
  if (isSaved(s, id)) { delete s[id]; return 'unsaved' }
  if (!id || id.length > MAX_ID) return 'full'
  if (Object.keys(s).length >= MAX_SAVED) return 'full'
  s[id] = { at: now }
  return 'saved'
}

export function unsave(s: SavedMap, id: string): void { delete s[id] }

/** Remind about a message at `when`. A reminder saves the message, as Slack's
 *  "Later" does: the Saved list is where a reminder can be seen and dropped. */
export function setReminder(s: SavedMap, id: string, when: number, now: number): boolean {
  if (!time(when)) return false
  if (!isSaved(s, id) && toggleSaved(s, id, now) !== 'saved') return false
  s[id].remind = when
  return true
}

export function clearReminder(s: SavedMap, id: string): void {
  if (isSaved(s, id)) delete s[id].remind
}

export const reminderOf = (s: SavedMap, id: string): number | undefined => (isSaved(s, id) ? s[id].remind : undefined)

/** The ids whose reminder is due at `now`, earliest first. A reminder that
 *  came due while the file was closed is due the moment it opens. */
export function dueReminders(s: SavedMap, now: number): string[] {
  return Object.entries(s)
    .filter(([, v]) => v.remind !== undefined && v.remind <= now)
    .sort((a, b) => a[1].remind! - b[1].remind!)
    .map(([id]) => id)
}

/** The earliest reminder still to come, if any. */
export function nextReminder(s: SavedMap): number | undefined {
  let next: number | undefined
  for (const v of Object.values(s)) if (v.remind !== undefined && (next === undefined || v.remind < next)) next = v.remind
  return next
}

/** Saved messages, the most recently saved first. */
export function savedList(s: SavedMap): Array<{ id: string } & SavedItem> {
  return Object.entries(s).map(([id, v]) => ({ id, ...v })).sort((a, b) => b.at - a.at)
}

export type RemindChoice = 'm20' | 'h1' | 'h3' | 'tomorrow'
export const REMIND_CHOICES: RemindChoice[] = ['m20', 'h1', 'h3', 'tomorrow']

/** When a choice comes due, from `now`, in the reader's own time zone:
 *  "tomorrow" is 9:00 on the next calendar day. */
export function remindAt(choice: RemindChoice, now: number): number {
  if (choice === 'm20') return now + 20 * 60_000
  if (choice === 'h1') return now + 60 * 60_000
  if (choice === 'h3') return now + 3 * 60 * 60_000
  const d = new Date(now)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, 9, 0, 0, 0).getTime()
}
