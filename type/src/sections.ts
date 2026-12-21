// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Section numbering — the PURE half of toc.ts, moved here so that a module
// which must not import the editor's chrome can still number headings.
//
// xref.ts needs the section number a heading displays ("see Section 4.2"), and
// it must be the SAME number toc.ts paints beside the heading and in the
// contents. Importing toc.ts from xref.ts closes model → xref → toc → render →
// model, and toc.ts touches render at EVALUATION time (its `wire()`), so an
// entry point that loads render first meets a temporal-dead-zone error. This
// file imports nothing at value level, so anything may import it; toc.ts
// re-exports every name, so no other caller changed. See toc.ts's header for
// the numbering rules themselves (skipped levels, leading zeros, roles).

import type { Block, TypeDoc } from './model.ts';

// ───────────────────────────────────────────────────────────── pure: headings

export type HeadKind = 'h1' | 'h2' | 'h3';

/** Heading LEVEL comes from the block kind. The document stays flat. */
export const HEAD_LEVEL: Readonly<Record<string, number>> = { h1: 1, h2: 2, h3: 3 };
export const DEPTH = 3;

export const isHeading = (b: Block): boolean => HEAD_LEVEL[b.kind] !== undefined;


/**
 * What a `role` means here.
 *
 * The field already exists for "authoring role, for restyling and for a table
 * of contents" (model.ts), and the app's own vocabulary already treats h1 as
 * the document title — the block-kind picker calls it "Title" and the outline
 * panel lists only h2/h3. So a title-roled heading is FURNITURE: a document's
 * name is not section 1 of itself.
 *
 * The four combinations of (numbered, listed) are all reachable, because all
 * four are things people actually want: a schedule heading that is listed but
 * not numbered, an appendix marker that is numbered but not listed.
 */
export const ROLES = {
  /** document furniture: no number, not in the TOC */
  title: { numbered: false, listed: false },
  subtitle: { numbered: false, listed: false },
  /** LaTeX's \section* — in the contents, without a number */
  unnumbered: { numbered: false, listed: true },
  /** numbered like its siblings, but kept out of the contents */
  unlisted: { numbered: true, listed: false },
} as const satisfies Record<string, { numbered: boolean; listed: boolean }>;

export type RoleName = keyof typeof ROLES;
export const EXCLUDE_ROLE: RoleName = 'unnumbered';

const roleOf = (b: Block): { numbered: boolean; listed: boolean } =>
  ROLES[(b.role ?? '').trim().toLowerCase() as RoleName] ?? { numbered: true, listed: true };

/** The document-level switch. Absent means ON — numbering is the default. */
export interface SectionSettings { numbered: boolean }

export function sectionSettings(doc: TypeDoc): SectionSettings {
  const raw = (doc as { sections?: unknown }).sections;
  const obj = raw && typeof raw === 'object' ? raw as Record<string, unknown> : undefined;
  // ABSENT MEANS OFF. Automatic numbering is opt-in, because the documents this
  // app opens mostly already carry their numbers in the heading text — every
  // contract reads "1. Scope of Work" — and numbering those again renders
  // "1.1 1. Scope of Work". The risk is asymmetric: on-by-default visibly
  // corrupts an existing document, off-by-default is a feature somebody has to
  // find. Verified on the starter contract, which is exactly this case.
  return { numbered: obj?.numbered === true };
}

/** Mutate the switch. The only thing in this file that writes to the model. */
export function setNumbered(doc: TypeDoc, on: boolean): void {
  const raw = (doc as { sections?: unknown }).sections;
  const obj = raw && typeof raw === 'object' ? { ...raw as object } : {};
  (doc as { sections?: unknown }).sections = { ...obj, numbered: on };
}

export interface Heading {
  id: string;
  kind: HeadKind;
  /** 1, 2 or 3 — from the kind, never stored separately */
  level: number;
  text: string;
  /** '1.2.3'; absent when numbering is off or this heading opts out */
  number?: string;
  /** does it belong in the table of contents? */
  listed: boolean;
}

/**
 * Every heading, numbered in document order.
 *
 * PURE: it reads the document and writes nothing, which is what makes it
 * testable in node and what makes "derived, never stored" true by construction
 * rather than by discipline.
 *
 * A heading that opts out of numbering does NOT advance the counters — it is
 * outside the sequence, not a gap in it, so its neighbours stay 3 and 4.
 */
export function headings(doc: TypeDoc): Heading[] {
  const numbering = sectionSettings(doc).numbered;
  const counters = new Array<number>(DEPTH).fill(0);
  const out: Heading[] = [];
  for (const b of doc.body) {
    const level = HEAD_LEVEL[b.kind];
    if (level === undefined) continue;
    const role = roleOf(b);
    const h: Heading = { id: b.id, kind: b.kind as HeadKind, level, text: b.text, listed: role.listed };
    if (numbering && role.numbered) {
      counters[level - 1]++;
      for (let i = level; i < DEPTH; i++) counters[i] = 0;
      // A skipped level shows as 0 — see the header. Leading zeros are dropped:
      // they mean the document never opened that level (a title-only h1), which
      // is not a hole in the sequence but a level the document does not use.
      h.number = counters.slice(0, level).join('.').replace(/^(?:0\.)+/, '');
    }
    out.push(h);
  }
  return out;
}

/** blockId → '1.2.3', for the blocks that have one. */
export function sectionNumbers(doc: TypeDoc): Map<string, string> {
  const m = new Map<string, string>();
  for (const h of headings(doc)) if (h.number) m.set(h.id, h.number);
  return m;
}

