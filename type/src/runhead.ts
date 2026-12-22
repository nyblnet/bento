// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Running heads and feet — the text at the top and the foot of every page.
//
// THE FORMAT, and why it is this one (docs/DECISIONS.md, 2026-12-21):
//
//   doc.running = {
//     head?:  { l?, c?, r? },     // left / centre / right of the running head
//     foot?:  { l?, c?, r? },     // the same, at the foot
//     first?: 'same' | 'bare',    // does page 1 carry them? absent = 'same'
//   }
//
// Each slot is PLAIN TEXT with `{{token}}` placeholders — "Page {{page}} of
// {{pages}}", "CONFIDENTIAL — {{title}}". The tokens are fields.ts's own:
// the same names, the same resolver (`resolveField`), so a running foot and a
// field in the body cannot disagree about what `{{page}}` means. A slot is not a
// block — it has no marks, no notes, no id — because a header that grew its own
// rich-text model would be a second editor nobody asked for; Word's header is a
// paragraph, and what people actually put in one is a line of small caps text
// and a page number.
//
// ABSENT MEANS EXACTLY TODAY. A document without `running` prints the title at
// the head (left) and the page number at the foot (centred) on every page,
// byte-for-byte as before this field existed — print.ts keeps its old branch
// for that case rather than routing it through the slots, so there is no
// chance of a stylesheet change sneaking into every old file's output.
//
// IT IS CONTENT. It is a document property (docclass.ts 'content'), so it is
// covered by every signature (canon.ts signs everything that is not VOLATILE),
// syncs to collaborators (the sync allowlist is that same class map), and
// travels with a view-only copy. "CONFIDENTIAL" on every page is part of what
// was agreed.
//
// No DOM in here: print.ts (a pure string function), parseDoc and the node rig
// all use it.

import type { TypeDoc } from './model.ts';
import { TOKEN, resolveField, type FieldContext } from './fields.ts';

export type Slot = 'l' | 'c' | 'r';
export type Slots = Partial<Record<Slot, string>> & { [extra: string]: unknown };
export interface Running {
  head?: Slots;
  foot?: Slots;
  first?: 'same' | 'bare';
  [extra: string]: unknown;
}

export const SLOTS: readonly Slot[] = ['l', 'c', 'r'];
/** Longest a slot may be. A running head is a line, not a paragraph. */
export const SLOT_MAX = 200;
/** The tokens offered as chips in the dialog — fields.ts resolves any of its own. */
export const RUN_TOKENS = ['page', 'pages', 'title', 'date', 'author', 'company'] as const;

/** What a document without `running` prints: title at the head, page at the foot. */
export const DEFAULT_RUNNING: Readonly<Running> = Object.freeze({
  head: { l: '{{title}}' },
  foot: { c: '{{page}}' },
});

/**
 * One slot's text, made safe to store: one line (the coordinator's rule — no
 * "\n" in document text until the owner decides soft breaks), no control
 * characters, and capped.
 */
export function cleanSlot(v: unknown): string | undefined {
  if (typeof v !== 'string') return undefined;
  // eslint-disable-next-line no-control-regex
  const s = v.replace(/[\r\n\u2028\u2029\t]+/g, ' ').replace(/[\u0000-\u001f\u007f]/g, '').slice(0, SLOT_MAX);
  return s.trim() ? s : undefined;
}

function readSlots(raw: unknown): Slots | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  const out: Slots = {};
  // unknown keys ride along, as they do at every level of the format
  for (const [k, v] of Object.entries(r)) if (!(SLOTS as readonly string[]).includes(k)) (out as Record<string, unknown>)[k] = v;
  for (const k of SLOTS) { const s = cleanSlot(r[k]); if (s !== undefined) out[k] = s; }
  return out;
}

/**
 * parseDoc's reader. Validates the known keys and keeps unknown ones (format
 * additivity: a newer build may add, say, `even`, and an older build opening
 * and saving the file must not delete it). Returns undefined when nothing is
 * left — an empty object is the same as absent, and is not stored.
 *
 * NOTE: an all-empty head with a set foot is MEANINGFUL ("no head"), so the
 * slots object is kept even when empty, as long as `running` itself exists with
 * something in it.
 */
export function readRunning(raw: unknown): { running?: Running; repaired: boolean } {
  if (raw === undefined) return { repaired: false };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { repaired: true };
  const r = raw as Record<string, unknown>;
  const out: Running = {};
  for (const [k, v] of Object.entries(r)) if (k !== 'head' && k !== 'foot' && k !== 'first') out[k] = v;
  const head = readSlots(r.head), foot = readSlots(r.foot);
  if (head) out.head = head;
  if (foot) out.foot = foot;
  if (r.first === 'bare') out.first = 'bare';
  else if (r.first === 'same') out.first = 'same';
  const changed = (raw: unknown, got: Slots | undefined) => {
    if (raw === undefined) return false;
    if (!got) return true;
    const o = raw as Record<string, unknown>;
    return SLOTS.some(k => o[k] !== got[k]);
  };
  const repaired = changed(r.head, head) || changed(r.foot, foot)
    || (r.first !== undefined && out.first !== r.first);
  return Object.keys(out).length ? { running: out, repaired } : { repaired: true };
}

/** The document's running heads, or the default when it never set any. */
export const runningOf = (doc: TypeDoc): Running =>
  liveRunning(doc) ?? DEFAULT_RUNNING;

/**
 * The document's OWN running heads, cleaned — or undefined when it set none.
 *
 * Cleaned at every READ, not only in parseDoc: a peer's value arrives over sync
 * and never passes through parseDoc (the same reason readPage is applied where
 * the page geometry is read). A junk value — a number where a slot should be,
 * an array, a whole object of nonsense — is read as "nothing there", never
 * handed to code that would call string methods on it.
 */
export function liveRunning(doc: TypeDoc): Running | undefined {
  const raw = (doc as { running?: unknown }).running;
  if (raw === undefined) return undefined;
  return readRunning(raw).running;
}

/**
 * Resolve the tokens in a slot for one page.
 *
 * fields.ts's TOKEN grammar and resolver — the only token engine in the app. An
 * UNBOUND token prints as nothing (paper never shows the machinery, the rule
 * fields.ts already follows); an unbalanced `{{` is not a token and prints as
 * written.
 */
export function resolveSlot(text: string, ctx: FieldContext, page: number, pages: number): string {
  const re = new RegExp(TOKEN.source, 'g');
  const pageCtx: FieldContext = { ...ctx, pageOf: () => page, pages };
  return text.replace(re, (_m, name: string, pad?: string) =>
    resolveField({ at: 0, name, ...(pad ? { pad: Number(pad) } : {}) }, pageCtx, 'running') ?? '');
}

/** Does page `n` (1-based) carry the running heads? */
export const runsOn = (run: Running, n: number): boolean => !(n === 1 && run.first === 'bare');

/** The three resolved strings of one band, for one page. */
export function bandText(slots: Slots | undefined, ctx: FieldContext, page: number, pages: number): Record<Slot, string> {
  // cleanSlot again, so a caller handed an uncleaned band still gets strings
  const one = (k: Slot): string => {
    const v = slots && typeof slots === 'object' ? cleanSlot((slots as Record<string, unknown>)[k]) : undefined;
    return v === undefined ? '' : resolveSlot(v, ctx, page, pages);
  };
  return { l: one('l'), c: one('c'), r: one('r') };
}

/**
 * What Apply writes: the STORED value with only what the person changed
 * replaced. The stored value may be a newer build's (a slot longer than this
 * build shows, a `first` it has no word for, keys it does not know) and it is
 * signed — so whatever the dialog did not change is written back exactly as it
 * was, never as this build's cleaned reading of it.
 */
export function mergeIntoRaw(raw: unknown, shown: Running, draft: { head: Slots; foot: Slots; bare: boolean }): Running {
  // No usable stored value: the dialog showed the DEFAULT, so start from it —
  // otherwise an untouched default slot would be written back as nothing.
  const usable = raw && typeof raw === 'object' && !Array.isArray(raw);
  const base: Record<string, unknown> = usable ? { ...(raw as object) }
    : { head: { ...(shown.head ?? {}) }, foot: { ...(shown.foot ?? {}) } };
  for (const band of ['head', 'foot'] as const) {
    const rawBand = base[band] && typeof base[band] === 'object' && !Array.isArray(base[band])
      ? { ...(base[band] as Record<string, unknown>) } : {};
    const was = clean(shown[band] ?? {}), now = clean(draft[band]);
    for (const k of SLOTS) {
      if (now[k] === was[k]) continue;            // untouched: keep the stored value verbatim
      if (now[k] === undefined) delete rawBand[k]; else rawBand[k] = now[k];
    }
    base[band] = rawBand;
  }
  const wasBare = shown.first === 'bare';
  if (draft.bare !== wasBare) { if (draft.bare) base.first = 'bare'; else delete base.first; }
  return base as Running;
}

/** The draft's slots, cleaned exactly as liveRunning cleans them. */
export function clean(s: Slots): Slots {
  const out: Slots = {};
  for (const k of SLOTS) { const v = cleanSlot(s[k]); if (v !== undefined) out[k] = v; }
  return out;
}

