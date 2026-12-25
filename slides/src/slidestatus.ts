// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
/**
 * Per-slide review workflow: a status (`Slide.status`) and an assignee
 * (`Slide.owner`). Pure data, no DOM — node-importable for the rigs
 * (scripts/test-slides-status.ts); the editor UI is editor/slidestatus.ts.
 *
 * Both fields are author metadata like comments: nothing that RENDERS a slide
 * reads them, the audience projection strips them (audience.ts) and so does
 * Save as template (`stripWorkflow`). Nothing here writes on its own: every
 * change is the user's explicit commit, so collab replicas never derive (and
 * re-send) a status from content. docs/DECISIONS.md 2026-12-21.
 */
import type { BentoDoc, Slide } from './model'

/** The statuses this build offers, in workflow order. */
export const STATUSES = ['draft', 'review', 'done'] as const
export type KnownStatus = typeof STATUSES[number]
/** 'other' = a word a newer build wrote: kept, shown neutrally, never offered. */
export type StatusKind = KnownStatus | 'none' | 'other'

/** What the assign dialog accepts (the untrusted gate allows more for pasted data). */
export const OWNER_MAX = 80

export function statusKind(s: { status?: unknown }): StatusKind {
  const v = s.status
  if (typeof v !== 'string' || v === '') return 'none'
  return (STATUSES as readonly string[]).includes(v) ? (v as KnownStatus) : 'other'
}

// C0/C1 controls, and the bidi embeddings/overrides/isolates that would let a
// name reorder the text around it in the chip and its tooltip
const STRIP = /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g

/** Trim, collapse whitespace, strip controls and bidi overrides, cap at
 *  OWNER_MAX. '' means unassign. */
export function normalizeOwner(v: string): string {
  const s = String(v ?? '').replace(/\s+/g, ' ').replace(STRIP, '').replace(/\s+/g, ' ').trim()
  return Array.from(s).slice(0, OWNER_MAX).join('').trim()
}

/** A stored name or status word as the chip and its tooltip show it. Stored
 *  values arrive by file, paste and sync without passing normalizeOwner, so
 *  the controls and bidi overrides are stripped here too, and the length is
 *  capped (with an ellipsis) so a crafted value cannot fill the chip or mint a
 *  100k-character tooltip. Display only: the document keeps the value. */
export function displayText(v: unknown, max = OWNER_MAX): string {
  if (typeof v !== 'string') return ''
  const s = v.replace(STRIP, '').replace(/\s+/g, ' ').trim()
  const chars = Array.from(s)
  return chars.length > max ? chars.slice(0, max - 1).join('').trimEnd() + '…' : s
}

const byId = (slides: Slide[], ids: string[]): Slide[] => {
  const want = new Set(ids)
  return slides.filter((s) => want.has(s.id))
}

/** The ids whose status WOULD change; empty = the editor does not commit (no
 *  empty undo steps). */
export function statusChanges(slides: Slide[], ids: string[], next: KnownStatus | null): string[] {
  return byId(slides, ids).filter((s) => (s.status ?? null) !== next).map((s) => s.id)
}

export function ownerChanges(slides: Slide[], ids: string[], next: string | null): string[] {
  const v = next ? next : null
  return byId(slides, ids).filter((s) => (s.owner ?? null) !== v).map((s) => s.id)
}

/** Mutate in place; null DELETES the key (never writes '' or 'none'). */
export function applyStatus(slides: Slide[], ids: string[], next: KnownStatus | null): void {
  for (const s of byId(slides, ids)) {
    if (next === null) delete s.status
    else s.status = next
  }
}

export function applyOwner(slides: Slide[], ids: string[], next: string | null): void {
  for (const s of byId(slides, ids)) {
    if (!next) delete s.owner
    else s.owner = next
  }
}

/** The status shared by every target ('mixed' when they differ) — the menu's
 *  checked row. */
export function commonStatus(slides: Slide[], ids: string[]): StatusKind | 'mixed' {
  const kinds = new Set(byId(slides, ids).map((s) => (statusKind(s) === 'other' ? `other:${s.status}` : statusKind(s))))
  if (kinds.size !== 1) return kinds.size ? 'mixed' : 'none'
  const [k] = kinds
  return k.startsWith('other:') ? 'other' : (k as StatusKind)
}

/** The owner shared by every target: `value` is the name ('' when none has
 *  one); `mixed` when the targets disagree. */
export function commonOwner(slides: Slide[], ids: string[]): { mixed: boolean; value: string } {
  // a non-string owner (a crafted file: open is not gated) counts as none
  const owners = new Set(byId(slides, ids).map((s) => (typeof s.owner === 'string' ? s.owner : '')))
  if (owners.size > 1) return { mixed: true, value: '' }
  const [v] = owners
  return { mixed: false, value: v ?? '' }
}

/** Names offered in the assign dialog, in order: the live session's peers,
 *  me, the deck's author, then owners already in the deck. Normalized,
 *  deduplicated case-insensitively, '' and the session's 'Guest' placeholder
 *  dropped, capped at `max`. */
export function ownerSuggestions(src: { peers: string[]; self?: string | null; author?: string; slides: Slide[] }, max = 8): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  const add = (raw: unknown) => {
    if (typeof raw !== 'string') return
    const v = normalizeOwner(raw)
    const key = v.toLocaleLowerCase()
    if (!v || key === 'guest' || seen.has(key)) return
    seen.add(key)
    out.push(v)
  }
  for (const p of src.peers) add(p)
  add(src.self)
  add(src.author)
  for (const s of src.slides) add(s.owner)
  return out.slice(0, max)
}

/** For templates and present-only files: the workflow of the deck they were made
 *  from means nothing there, and collaborators' names must not travel into every
 *  copy. */
export function stripWorkflow(doc: BentoDoc): void {
  for (const s of [...doc.slides, ...(doc.layouts ?? [])]) {
    delete s.status
    delete s.owner
  }
}
