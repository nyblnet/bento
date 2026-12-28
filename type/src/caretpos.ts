// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Where a collaborator's caret is, on the wire — and the gate it passes on the
// way back in. DOM-free on purpose: scripts/test-type-carets.ts drives it in
// node, and it is the only part of remote carets that reads peer input.
//
// WHY `sel`. The kernel's PresenceInfo (kernel/src/sync/session.ts) carries
// `slide` (for type: the caret's block id) and `sel`, documented as "selected
// element ids", and touchPeer keeps only the fields it knows. A typed offset
// field would be a kernel change — the serialized zone — so the offsets ride
// inside `sel` in a PREFIXED encoding:
//
//     sel: ['@<blockId>:<at>:<to>']
//
// The `@` is what makes the entry unambiguous: no element id in any Bento app
// starts with one, and a type client from before this file ignores `sel`
// altogether (it only ever read `slide`), so the old and the new interoperate
// in both directions — an old peer is drawn at block granularity by nobody and
// breaks nothing.
//
// EVERYTHING RECEIVED IS HOSTILE. A peer is anyone holding the room key, and
// the relay is blind, so `sel` arrives as whatever JSON a modified client sent
// — the kernel checks only that it is an array. decodePeerCaret accepts one
// exact shape, bounds every number, requires the block to exist in OUR copy of
// the document, and clamps the offsets to that block's text, so the worst a
// lying peer can do is draw a caret somewhere real.

import type { TypeDoc } from './model.ts';

export interface PeerCaret { block: string; at: number; to: number }

/** Longest entry we will look at — an id is short; a megabyte string is not one. */
export const MAX_ENTRY = 200;
/** Entries examined per peer — `sel` is an array of unbounded length on the wire. */
export const MAX_ENTRIES = 8;

const ENTRY = /^@([^\s:@]{1,128}):(\d{1,9}):(\d{1,9})$/;

/** This copy's caret, as the `sel` entry peers read. `[]` when there is none to send. */
export function encodeCaret(c: { id: string; at: number; to?: number } | null | undefined): string[] {
  if (!c || typeof c.id !== 'string' || !/^[^\s:@]{1,128}$/.test(c.id)) return [];
  const at = Math.max(0, Math.floor(c.at) || 0);
  const to = c.to === undefined ? at : Math.max(0, Math.floor(c.to) || 0);
  return [`@${c.id}:${Math.min(at, to)}:${Math.max(at, to)}`];
}

/** The caret a peer's `sel` names, validated against OUR document; null otherwise. */
export function decodePeerCaret(sel: unknown, doc: Pick<TypeDoc, 'body'>): PeerCaret | null {
  if (!Array.isArray(sel)) return null;
  const n = Math.min(sel.length, MAX_ENTRIES);
  for (let i = 0; i < n; i++) {
    const s = sel[i];
    if (typeof s !== 'string' || s.length > MAX_ENTRY || s.charCodeAt(0) !== 64 /* @ */) continue;
    const m = ENTRY.exec(s);
    if (!m) continue;
    const block = doc.body.find(b => b.id === m[1]);
    if (!block || typeof block.text !== 'string') continue;
    const len = block.text.length;
    const a = Math.min(Number(m[2]), len);
    const b = Math.min(Number(m[3]), len);
    return { block: block.id, at: Math.min(a, b), to: Math.max(a, b) };
  }
  return null;
}

/**
 * A peer's colour, only if it is plainly a colour. It reaches `style`, and
 * while a CSS value cannot run script, `url(…)` in a background can phone
 * home — which an E2E document must never do on a stranger's say-so.
 */
export function safeColor(c: unknown): string {
  if (typeof c === 'string' && /^(#[0-9a-f]{3,8}|(rgb|hsl)a?\([0-9.,%\s/deg]{1,48}\))$/i.test(c.trim())) return c.trim();
  return '#7a7a7a';
}

/**
 * A peer's display name, bounded: it is drawn on the page. `fallback` is for a
 * peer with no name, and is passed in already translated (`t('Guest')` at the
 * call site, at render time) — this module stays DOM- and i18n-free.
 */
export function safeName(n: unknown, fallback = 'Guest'): string {
  const s = typeof n === 'string' ? n.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '').trim() : '';
  return (s || fallback).slice(0, 40);
}
