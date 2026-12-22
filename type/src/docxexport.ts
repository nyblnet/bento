// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// bento/type → Word (.docx), the pure half. No DOM: scripts/test-type-docxout.ts
// runs it in node, and docxout.ts is the menu item and dialog around it.
//
// ONE WRITER, NOT TWO. The .docx is produced by convert/src/docx-write — the
// same writer the convert CLI and (later) bento.page/convert call through
// convert/src/export-docx.ts — and with the SAME options that composer passes
// (type's built-in styles, its kind → style table, its paragraph defaults and
// its default face and size). We do not call typeToDocx itself only because
// its input reader (convert/src/deliver.ts) imports bento/slides' model and the
// update channel; in the app the document is already parsed, so the composer's
// two remaining steps are repeated here verbatim: strip the capabilities, then
// write. If the composer's options change, change them here too —
// scripts/test-type-docxout.ts pins the two against each other.
//
// NEVER A KEY IN A WORD FILE. The live-collaboration credentials (doc.collab:
// the room key, the owner's private key, an invite) and an embedded sheet's
// own capabilities are stripped before the writer sees the document, even
// though the writer reads none of them: a .docx is mailed to people the
// sharing settings never considered.

import { isKnownKind } from './kinds.ts';
import { hasPageFurniture } from './furniture.ts';
import { exportDocx, type ExportDoc, type StyleIn } from '../../convert/src/docx-write/index.ts';
import type { FidelityReport } from '../../convert/src/report.ts';
import { withoutCaps } from '../../kernel/src/docfields.ts';
import { withoutEmbeddedCaps, type TypeDoc } from './model.ts';
import { BUILT_IN_STYLES, DEFAULT_STYLE_ID } from './docstyles.ts';
import { DOC_DEFAULTS } from './layout.ts';

/** type's own default face (styles.css `.t-paper` font fallback) and size —
 *  the same two values convert/src/export-docx.ts passes. */
export const TYPE_FAMILY = '"Iowan Old Style", "Palatino Linotype", Palatino, Georgia, serif';
export const TYPE_SIZE = 17;

/** One kind of loss, folded across the places it happened. */
export interface Loss {
  verdict: 'approximated' | 'dropped';
  code: string;
  /** the writer's own sentence, in English — the dialog localizes known codes */
  detail: string;
  count: number;
  /** 1-based paragraph numbers, ascending; empty when it is the whole document */
  paragraphs: number[];
}

export interface TypeDocxResult {
  bytes: Uint8Array;
  /** a filename safe on every platform, ending .docx */
  name: string;
  report: FidelityReport;
  losses: Loss[];
  stats: { paragraphs: number; lists: number; links: number };
}

/**
 * The note EVERY export carries: Word reflows lines and pages itself. True and
 * worth saying once in the report, but on its own it is not a loss to warn
 * about, so it does not turn a clean export into a dialog.
 */
export const ALWAYS = 'layout-not-identical';

/**
 * Approximations that are TRUE OF NEARLY EVERY EXPORT and change no words:
 * type's own default face is written as the nearest face Word ships, and a
 * weight between regular and bold is rounded. They are listed when the dialog
 * opens for something else, but on their own they do not open it — a report
 * that appears on every export is a report nobody reads, and then the one
 * that says "your comments did not make it" goes unread too.
 */
export const QUIET: ReadonlySet<string> = new Set([ALWAYS, 'font-substituted', 'font-weight-rounded']);

/** Does this export need the report dialog, or is a toast the honest answer? */
export const needsReport = (losses: Loss[]): boolean => losses.some(l => !QUIET.has(l.code));

/**
 * A title → a filename. Path separators, the characters Windows refuses,
 * control and bidi-override characters are replaced; trailing dots and spaces
 * (which Windows strips, silently renaming) are trimmed; the reserved device
 * names are prefixed; and it is capped well under every file system's limit.
 */
export function docxName(title: string | undefined): string {
  let s = String(title ?? '')
    .normalize('NFC')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '')
    .replace(/[\\/:*?"<>|]+/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[.\s-]+/, '')
    .replace(/[.\s]+$/, '');
  if ([...s].length > 120) s = [...s].slice(0, 120).join('').trim();
  if (!s) s = 'Untitled';
  if (/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(s)) s = `_${s}`;
  return `${s}.docx`;
}

/** The report as losses: carried entries left out, one row per code, dropped first. */
export function lossesOf(report: FidelityReport): Loss[] {
  const by = new Map<string, Loss>();
  for (const e of report.entries) {
    if (e.verdict === 'carried') continue;
    const key = `${e.verdict}\u0000${e.code}`;
    const cur = by.get(key) ?? { verdict: e.verdict, code: e.code, detail: e.detail, count: 0, paragraphs: [] };
    cur.count += e.count;
    const m = /^paragraph (\d+)$/.exec(e.where);
    if (m && !cur.paragraphs.includes(Number(m[1]))) cur.paragraphs.push(Number(m[1]));
    by.set(key, cur);
  }
  const rank = (v: Loss['verdict']) => (v === 'dropped' ? 0 : 1);
  return [...by.values()]
    .map(l => ({ ...l, paragraphs: l.paragraphs.sort((a, b) => a - b) }))
    .sort((a, b) => rank(a.verdict) - rank(b.verdict));
}

/** The document as it may leave the app: no sharing keys, no embedded capabilities. */
export function exportable(doc: TypeDoc): TypeDoc {
  return withoutEmbeddedCaps(withoutCaps(doc));
}

/** The whole export. `at` fixes the zip timestamps (the writer's default is already fixed). */
export async function typeDocx(doc: TypeDoc, at?: Date): Promise<TypeDocxResult> {
  const clean = exportable(doc);
  const { bytes, report, stats } = await exportDocx(clean as unknown as ExportDoc, {
    builtInStyles: BUILT_IN_STYLES as unknown as Record<string, StyleIn>,
    kindStyles: DEFAULT_STYLE_ID as Record<string, string>,
    layoutDefaults: DOC_DEFAULTS,
    defaultFamily: TYPE_FAMILY,
    defaultSize: TYPE_SIZE,
    ...(at ? { at } : {}),
  });
  // The writer (convert/) writes a kind it has no word for as a plain paragraph
  // and reports nothing, so say it here. The report itself stays the writer's.
  const newer = clean.body.flatMap((b, i) => (isKnownKind(b.kind) ? [] : [i + 1]));
  const losses = lossesOf(report);
  if (newer.length) losses.push({ verdict: 'approximated', code: 'newer-kind', count: newer.length, paragraphs: newer,
    detail: 'content from a newer version of bento/type is written as plain paragraphs' });
  // nor does it know what this app draws around the text on every page; first,
  // because a CONFIDENTIAL mark that did not travel is the loss that matters
  if (hasPageFurniture(clean)) losses.unshift({ verdict: 'dropped', code: 'page-furniture', count: 1, paragraphs: [],
    detail: 'custom headers and footers, a watermark and line numbers are left out' });
  return { bytes, name: docxName(clean.title), report, losses, stats };
}
