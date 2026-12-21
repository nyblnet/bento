// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Where a registered menu item SITS in the File menu — by section, not by a
// bare number.
//
// WHY. Every feature reaches the File menu through registerMenuItem with an
// `order`, and an order is only meaningful against the other orders it was
// chosen beside. Twenty features chosen in twenty branches reused the same
// handful of numbers: merged, the menu interleaved unrelated rows (the four
// writing-mode toggles landed at rows 22, 25, 27 and 30, an export beside a
// bibliography import) and ran to 31 rows in one undifferentiated list. A
// section is a word a feature author can choose without seeing anyone else's
// branch, and it groups what belongs together however many land.
//
// TWO WAYS IN, so no open branch has to change to land in the right place:
//   1. a spec may say `section` itself (features.ts MenuSpec), which wins;
//   2. otherwise SECTION_BY_ID below names the section for every menu id the
//      app and its open branches register. An id in neither lands in Tools —
//      visible, reachable, and obviously in need of a home.
//
// DOM-FREE on purpose: scripts/test-type-menus.ts exercises the grouping and
// the ordering in node, and main.ts only renders what this returns.

/** The sections, in the order the File menu shows them. */
export const SECTIONS = ['new', 'open', 'export', 'review', 'page', 'view', 'tools'] as const;
export type MenuSection = typeof SECTIONS[number];
/** `file` is accepted as an alias of `open` — "it is a file thing". */
export type MenuSectionIn = MenuSection | 'file';

export const DEFAULT_SECTION: MenuSection = 'tools';

/**
 * The fallback home of every menu id known when this was written — on main
 * and on the open type branches (claude/type-*). A spec's own `section` beats
 * this table; an id missing from both lands in DEFAULT_SECTION.
 */
export const SECTION_BY_ID: Readonly<Record<string, MenuSection>> = {
  // new
  'new-from-template': 'new',
  // open and import
  'docx-open': 'open',
  'md-import': 'open',
  'cite-import': 'open',
  // export
  'export-docx': 'export',
  'md-export': 'export',
  'md-copy': 'export',
  'mail-merge': 'export',
  // review — what happened to the text, and what it says
  'compare': 'review',
  'history': 'review',
  'terms': 'review',
  'style-check': 'review',
  'style-check-settings': 'review',
  // page — how the document prints
  'running': 'page',
  'watermark': 'page',
  'line-numbers': 'page',
  // view — the reader's own preferences, never stored in the document
  'reading-view': 'view',
  'comments-visibility': 'view',
  'focus-mode': 'view',
  'focus-unit': 'view',
  'typewriter': 'view',
  'word-goal': 'view',
  // tools
  'command-palette': 'tools',
  'smartype': 'tools',
  'fields-from-tokens': 'tools',
};

const isSection = (s: unknown): s is MenuSection =>
  typeof s === 'string' && (SECTIONS as readonly string[]).includes(s);

/** The section a spec lands in: its own word first, then the table, then Tools. */
export function sectionOf(spec: { id: string; section?: MenuSectionIn }): MenuSection {
  const own = spec.section === 'file' ? 'open' : spec.section;
  if (isSection(own)) return own;
  const mapped = Object.prototype.hasOwnProperty.call(SECTION_BY_ID, spec.id) ? SECTION_BY_ID[spec.id] : undefined;
  return mapped ?? DEFAULT_SECTION;
}

/**
 * Group specs by section, each section sorted by `order` (absent = 100, as
 * features.ts byOrder) and then by its RESOLVED label, so two items that share
 * an order still sit in a stable, readable sequence rather than in whatever
 * order their modules happened to be imported.
 */
export function groupMenuItems<T extends { id: string; order?: number; section?: MenuSectionIn }>(
  specs: readonly T[],
  label: (spec: T) => string,
): Map<MenuSection, T[]> {
  const out = new Map<MenuSection, T[]>(SECTIONS.map(s => [s, [] as T[]]));
  for (const s of specs) out.get(sectionOf(s))!.push(s);
  for (const list of out.values()) {
    list.sort((a, b) =>
      ((a.order ?? 100) - (b.order ?? 100)) ||
      label(a).localeCompare(label(b)) ||
      a.id.localeCompare(b.id));
  }
  return out;
}

/**
 * How tall an open menu may be: from its top to the bottom of the VISUAL
 * viewport, less the safe-area inset (the home indicator) and a small gap.
 *
 * All in layout-viewport coordinates, because that is what
 * getBoundingClientRect reports: the visual viewport's bottom there is
 * `offsetTop + height`, which differs from `height` alone once the page is
 * pinch-zoomed or an on-screen keyboard has scrolled it. Never below `min`,
 * so a menu opened in a very short window still shows a few rows to scroll.
 */
export function menuMaxHeight(o: {
  viewTop: number; viewHeight: number; menuTop: number; safeBottom?: number; gap?: number; min?: number;
}): number {
  const bottom = o.viewTop + o.viewHeight - Math.max(0, o.safeBottom ?? 0) - (o.gap ?? 8);
  const top = Math.max(o.viewTop, o.menuTop);
  return Math.max(o.min ?? 120, Math.floor(bottom - top));
}
