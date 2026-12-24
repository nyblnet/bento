// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Forward compatibility: PARSE KEEPS, RENDER SANITIZES.
//
// bento/type is unreleased. The day the first build ships, its parseDoc becomes
// frozen code inside every file that build saves, and PLATFORM §3 requires that
// an OLDER build opens a NEWER file without losing anything. Two things make
// that sharper here than in a format without signatures:
//
//   1. A reader that rebuilds a known object field-by-field (a mark, a note
//      anchor, a cross-reference, a table cell's placement) silently deletes
//      whatever a later build added to it — a merged cell's span, a mark's new
//      attribute, a reference's new style — the first time an old build saves.
//   2. canon.ts signs document CONTENT. A destructive parse therefore makes the
//      mere act of OPENING a newer signed file and saving it break every
//      signature on it, with no edit anywhere.
//
// So readers validate the fields they KNOW, and carry every key they do not
// know verbatim. What reaches a sink (CSS, an attribute, a print string) is
// sanitized at the sink, where it always had to be anyway, because a synced
// value never passes parseDoc.
//
// The deliberate exceptions — clamps that stay in the reader because moving
// them to every consumer is not safe yet — are listed in docs/DECISIONS.md
// (2026-12-21, "type's forward-compat rule").

/** The keys of `o` that are not in `known`, or undefined when there are none. */
export function extrasOf(o: unknown, known: readonly string[]): Record<string, unknown> | undefined {
  if (!o || typeof o !== 'object' || Array.isArray(o)) return undefined;
  let out: Record<string, unknown> | undefined;
  for (const k of Object.keys(o)) {
    if (known.includes(k) || k === '__proto__') continue;
    (out ??= {})[k] = (o as Record<string, unknown>)[k];
  }
  return out;
}

/** A stable string for a set of extra keys — sorted, so key order never matters. */
export function extrasKey(x: Record<string, unknown> | undefined): string {
  if (!x) return '';
  const keys = Object.keys(x).sort();
  try { return JSON.stringify(keys.map(k => [k, x[k]])); } catch { return keys.join('\u0000'); }
}

export const MARK_KEYS = ['t', 'from', 'to', 'href', 'by', 'at', 'family', 'size'] as const;
export const NOTE_KEYS = ['id', 'at'] as const;
export const REF_KEYS = ['to', 'at', 'style'] as const;
export const CITE_KEYS = ['at', 'keys', 'locator', 'suppressAuthor'] as const;
export const FIELD_KEYS = ['at', 'name', 'pad'] as const;

/**
 * Carry unknown keys from the items a block HAD to the items it has after the
 * editor read it back from the DOM (render.ts readBlock rebuilds marks and
 * atoms from what the browser shows, and the browser only shows what this
 * build understands).
 *
 * Items are matched by `key` — the identity this build can see — in order, so
 * the nth "bold" mark after an edit inherits the nth "bold" mark's extras. It
 * is a best effort by construction: an edit that splits one run into two gives
 * the extras to the first piece. Known fields always come from `next`.
 */
export function carryExtras<T extends object>(
  prev: readonly T[] | undefined, next: T[], known: readonly string[], key: (x: T) => string,
): T[] {
  if (!prev?.length || !next.length) return next;
  const pool = new Map<string, Array<Record<string, unknown>>>();
  for (const p of prev) {
    const x = extrasOf(p, known);
    if (!x) continue;
    const k = key(p);
    (pool.get(k) ?? pool.set(k, []).get(k)!).push(x);
  }
  if (!pool.size) return next;
  return next.map(n => {
    const q = pool.get(key(n));
    const x = q?.shift();
    return x ? { ...x, ...n } : n;
  });
}

/** A short, inert string, or undefined. For enum-like values a later build may extend. */
export const shortString = (v: unknown, max = 40): string | undefined =>
  typeof v === 'string' && v.length > 0 && v.length <= max ? v : undefined;

/**
 * An image width as the renderers may use it: a fraction of the measure in
 * (0, 1], or undefined (full width). parseDoc keeps a width it does not
 * understand (forward.ts header); every sink that draws it goes through this.
 */
export const imageFraction = (w: unknown): number | undefined =>
  typeof w === 'number' && w > 0 && w <= 1 ? w : undefined;

/**
 * Rebuild an object from what a reader VALIDATED, keeping every key it does
 * not know — in the file's own key order, so a value this build understands
 * nothing about comes back byte for byte, not merely equal.
 *
 * `known` lists the keys this build owns: for those, `validated` decides (a
 * key it leaves undefined is dropped). Every other key of `raw` is carried.
 * Keys `validated` sets that `raw` lacked go at the end.
 */
export function rebuild<T extends object>(raw: unknown, known: readonly string[], validated: T): T {
  const out: Record<string, unknown> = {};
  const v = validated as Record<string, unknown>;
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    for (const k of Object.keys(raw)) {
      if (k === '__proto__') continue;
      if (known.includes(k)) { if (v[k] !== undefined) out[k] = v[k]; }
      else out[k] = (raw as Record<string, unknown>)[k];
    }
  }
  for (const k of Object.keys(v)) if (!(k in out) && v[k] !== undefined) out[k] = v[k];
  return out as T;
}
