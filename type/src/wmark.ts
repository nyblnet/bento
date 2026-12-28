// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Page watermarks — the DATA half (no DOM, so the model, print.ts and the node
// rig can all import it). The editing half is watermark.ts.
//
// `doc.watermark` is ONE optional, strictly additive field:
//
//   { text: "DRAFT", angle?: "diagonal" | "horizontal" }
//
// ABSENT MEANS NO WATERMARK, so every file written before this existed prints
// byte-for-byte as it did (scripts/test-type-watermark.ts pins the hash).
//
// It is DOCUMENT CONTENT (docclass.ts), like `page`: "DRAFT" across a contract
// is part of what the parties are looking at, so it is signed, it syncs, and a
// view-only copy keeps it. The text is whatever the author typed (a preset is
// written in the author's UI language at the moment they choose it) — the mark
// does not change per reader.
//
// KEPT VERBATIM IN THE MODEL, CLEANED ON EVERY READ. parseDoc does not touch
// it (it is signed content, and a newer build's shape must survive an open and
// a save untouched, or its signatures would read "changed"); everything that
// RENDERS goes through liveWatermark. A peer's value arrives over sync without
// parseDoc anyway, and print.ts builds its page as a STRING. A junk value — a
// number, an array, a 2 MB string, a newline — is read as "one line of at most
// WM_MAX characters" or as nothing, never handed to code that would call string
// methods on it.

import type { TypeDoc } from './model.ts';

export type WmAngle = 'diagonal' | 'horizontal';

export interface Watermark {
  text: string;
  /** absent = diagonal, the usual look */
  angle?: WmAngle;
  /** unknown keys are PRESERVED — format additivity (PLATFORM §3) */
  [extra: string]: unknown;
}

/** Longer than this stops being a mark and starts being a paragraph. */
export const WM_MAX = 60;

/** One line, no control characters, capped; undefined when nothing is left. */
export function cleanWmText(v: unknown): string | undefined {
  if (typeof v !== 'string') return undefined;
  // eslint-disable-next-line no-control-regex
  const s = v.slice(0, WM_MAX * 4).replace(/[\r\n\u2028\u2029\t]+/g, ' ').replace(/[\u0000-\u001f\u007f]/g, '')
    .trim().slice(0, WM_MAX).trim();
  return s ? s : undefined;
}

/**
 * Read a raw `watermark` value. `repaired` says a present value was not
 * already in clean form (parseDoc reports it).
 */
export function readWatermark(raw: unknown): { watermark?: Watermark; repaired: boolean } {
  if (raw === undefined) return { repaired: false };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { repaired: true };
  const r = raw as Record<string, unknown>;
  const text = cleanWmText(r.text);
  if (!text) return { repaired: true };
  const out: Watermark = { text };
  // unknown keys ride along, as they do at every level of the format
  for (const [k, v] of Object.entries(r)) if (k !== 'text' && k !== 'angle') out[k] = v;
  if (r.angle === 'horizontal' || r.angle === 'diagonal') out.angle = r.angle;
  const repaired = text !== r.text || (r.angle !== undefined && out.angle === undefined);
  return { watermark: out, repaired };
}

/** The document's watermark, cleaned — or undefined when it has none. */
export function liveWatermark(doc: TypeDoc): Watermark | undefined {
  const raw = (doc as { watermark?: unknown }).watermark;
  if (raw === undefined) return undefined;
  return readWatermark(raw).watermark;
}

/**
 * The font size, in px, that fits the mark across a page of this size: along
 * the diagonal (or the width), with room to spare, never comically large for a
 * one-word mark nor unreadably small for a long one. Pure arithmetic so screen
 * and print agree.
 */
export function wmFontSize(text: string, angle: WmAngle | undefined, w: number, h: number): number {
  const span = angle === 'horizontal' ? w * 0.78 : Math.hypot(w, h) * 0.62;
  // an uppercase sans glyph averages ~0.66em, plus the letter-spacing below
  const len = Math.max(4, [...text].length);
  return Math.round(Math.min(140, Math.max(24, span / (len * 0.72))));
}

/** CSS rotation for the angle — along the page's own diagonal, bottom-left to
 *  top-right, as Word draws it. Screen and print share it. */
export const wmRotate = (angle: WmAngle | undefined, w: number, h: number): string =>
  angle === 'horizontal' ? 'none' : `rotate(${(-Math.atan2(h, w) * 180 / Math.PI).toFixed(2)}deg)`;
