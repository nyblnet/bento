// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// A PRIVATE TALK: what Slack calls a DM and Signal a chat, without a server.
//
// One talk is one membership (README "What a talk is"), so a conversation the
// rest of a talk must not read cannot be a channel inside it: everyone holding
// the file, or an invite copy of it, holds every channel's key. A private
// conversation is therefore ANOTHER TALK — its own docId, its own room, its own
// read key, its own owner key — made here from nothing and written to its own
// files. Nothing of the open talk goes into it (not a message, a channel, a
// person, a pin or a file), and nothing about it goes into the open talk: the
// caller never commits to the open talk's store unless the person asks for a
// note there, and that note carries no link, room or key.
//
// Pure and DOM-free: privateui.ts asks, mints the credentials with the
// kernel's own minting (sync/online.ts mintCollab, mintInvite) and writes the
// files; this module only builds the documents, so the rig drives it directly.

import { emptyDoc, GENERAL, post, type Author, type TalkDoc } from './model.ts'
import { inviteCopy, type Invite } from './share.ts'
import { STARTER_AUTHOR } from './starter.ts'

/** The longest name a private talk's title takes from either person. */
export const MAX_NAME = 60
/** The longest title, the same bound as the title field's (view.ts). */
export const MAX_TITLE = 120

/** A name someone else typed, as one bounded line: no line breaks, no control
 *  or bidi-override characters (a title is shown in the tab, the file name
 *  and the bar), runs of space folded. Still TEXT: the caller never parses it. */
export function oneLine(s: unknown, max = MAX_NAME): string {
  return String(s ?? '')
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
    .trim()
}

/** A name someone else chose, as words INSIDE a message the app or this reader
 *  posts (the starter note, the note in the open talk). Message text goes
 *  through md.ts, so a name like "https://phish.example" would become a link
 *  and "*x*" emphasis — in a note that promises no link, under the app's or the
 *  reader's own name. So: the marks md.ts honours a backslash on are escaped,
 *  "://" gets an invisible word joiner (no bare link starts), and a leading
 *  ">" or "-" (a quote or list where a translation puts {name} first) gets one
 *  too. What shows is still exactly the name. */
export function asText(name: string): string {
  const s = name.replace(/[\\*_~`]/g, '\\$&').replace(/:\/\//g, ':\u2060//')
  return /^[>-]/.test(s) ? '\u2060' + s : s
}

/** "Ana & Ben": both names when there are two, else the one there is, else
 *  `fallback` (the caller's translated "Private talk"). */
export function privateTitle(mine: string, theirs: string, fallback: string): string {
  const a = oneLine(mine)
  const b = oneLine(theirs)
  return (a && b ? `${a} & ${b}` : a || b || oneLine(fallback, MAX_TITLE)).slice(0, MAX_TITLE)
}

/** Credentials as the kernel mints them (sync/online.ts mintCollab). */
type Creds = NonNullable<TalkDoc['collab']>

export interface PrivateSpec {
  title: string
  /** FRESH credentials for this talk alone: never the open talk's */
  creds: Creds
  /** what the app says first in it, one message per entry */
  note: string[]
  /** who is starting it, and what they say first (optional) */
  author: Author
  first?: string
  now?: number
}

/**
 * The private talk, as its owner's copy. Built from an EMPTY talk, so there is
 * no field of any other talk in it to strip. It is born LIVE (`on: true`): it
 * exists to be shared with the person it is for, and the invite copy made
 * from it joins on open, so the owner's copy does too.
 */
export function privateTalk(spec: PrivateSpec, fallbackTitle = 'Private talk'): TalkDoc {
  const now = spec.now ?? Date.now()
  const doc = emptyDoc(oneLine(spec.title, MAX_TITLE) || oneLine(fallbackTitle, MAX_TITLE))
  doc.collab = { ...spec.creds, on: true }
  delete doc.collab.shared // minted as `false`, "nobody has shared this yet"
  const general = doc.channels.find((c) => c.id === GENERAL)!
  general.messages = spec.note.map((text, i) => ({
    id: `m-private-${i + 1}`, by: STARTER_AUTHOR, name: 'bento/talk', at: now + i, text,
  }))
  if (spec.first?.trim()) post(doc, GENERAL, spec.author, spec.first, undefined, now + spec.note.length)
  return doc
}

/** The copy for the other person: the private talk's invite, signed by the
 *  private talk's OWN owner key. Null unless `doc` is that owner's copy. */
export function privateInvite(doc: TalkDoc, invite: Invite): TalkDoc | null {
  return inviteCopy(doc, invite)
}

/** A file name from a title, as the kernel's suggestedFileName builds one. */
export function privateFileName(title: string, suffix = ''): string {
  const base = oneLine(title, MAX_TITLE).replace(/[^\w\d-]+/g, '_').replace(/^_+|_+$/g, '') || 'Private_talk'
  return `${base}${suffix ? `-${suffix}` : ''}.bento.html`
}
