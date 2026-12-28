#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/type: where a registered menu row lands.  node scripts/test-type-menus.ts
//
// Features join the File menu through registerMenuItem, chosen in separate
// branches. With a bare `order` alone, a merge of the open type branches put
// 25 registered rows in one list, unrelated rows interleaved wherever two
// branches picked the same number. menusections.ts groups them by SECTION;
// this pins that grouping:
//
//   1. a spec's own `section` wins; `file` means `open`;
//   2. otherwise the id table decides — every id the open branches register
//      has a home, and the writing-mode rows land together in View;
//   3. an unknown id lands in Tools (reachable, never dropped);
//   4. within a section: order, then label, then id — stable whatever the
//      import order;
//   5. no spec is lost or duplicated.

import { SECTIONS, SECTION_BY_ID, DEFAULT_SECTION, sectionOf, groupMenuItems, menuMaxHeight, type MenuSectionIn } from '../type/src/menusections.ts';

let checks = 0, failures = 0;
const ok = (c: boolean, m: string) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`); } else console.log(`  ok    ${m}`); };

type S = { id: string; order?: number; section?: MenuSectionIn; label: string };

// 1. own section wins
ok(sectionOf({ id: 'md-export', section: 'page' }) === 'page', 'a spec\'s own section beats the id table');
ok(sectionOf({ id: 'x', section: 'file' }) === 'open', "'file' is an alias of 'open'");
ok(sectionOf({ id: 'md-export', section: 'nonsense' as never }) === 'export', 'an unknown own section falls back to the id table');

// 2. the ids the open type branches register (claude/type-*, 2026-12-21)
const KNOWN: Record<string, string> = {
  'new-from-template': 'new', 'docx-open': 'open', 'md-import': 'open', 'cite-import': 'open',
  'export-docx': 'export', 'md-export': 'export', 'md-copy': 'export', 'mail-merge': 'export',
  'compare': 'review', 'history': 'review', 'terms': 'review', 'style-check': 'review', 'style-check-settings': 'review',
  'running': 'page', 'watermark': 'page', 'line-numbers': 'page',
  'reading-view': 'view', 'comments-visibility': 'view', 'focus-mode': 'view', 'focus-unit': 'view', 'typewriter': 'view', 'word-goal': 'view',
  'command-palette': 'tools', 'smartype': 'tools', 'fields-from-tokens': 'tools',
};
for (const [id, sec] of Object.entries(KNOWN)) ok(sectionOf({ id }) === sec, `${id} → ${sec}`);
ok(Object.keys(SECTION_BY_ID).length === Object.keys(KNOWN).length, 'the table names exactly the known ids');
ok(Object.values(SECTION_BY_ID).every(s => (SECTIONS as readonly string[]).includes(s)), 'every table entry is a real section');

// 3. unknown ids
ok(sectionOf({ id: 'something-new' }) === DEFAULT_SECTION && DEFAULT_SECTION === 'tools', 'an unknown id lands in Tools');
ok(sectionOf({ id: '__proto__' }) === 'tools' && sectionOf({ id: 'constructor' }) === 'tools', 'prototype names are not table hits');

// 4. ordering within a section — the interleave the merge produced
const specs: S[] = [
  { id: 'word-goal', order: 62, label: 'Set word goal…' },
  { id: 'focus-mode', order: 60, label: 'Focus on the current paragraph' },
  { id: 'running', order: 60, label: 'Header & footer…' },
  { id: 'typewriter', order: 62, label: 'Typewriter scrolling' },
  { id: 'focus-unit', order: 61, label: 'Focus on the sentence, not the paragraph' },
  { id: 'watermark', order: 61, label: 'Watermark…' },
  { id: 'comments-visibility', label: 'Hide comments' },
  { id: 'reading-view', order: 30, label: 'Reading view' },
  { id: 'mystery', label: 'Mystery' },
  { id: 'command-palette', order: 1, label: 'Find a command…' },
];
const g = groupMenuItems(specs, s => s.label);
ok([...g.keys()].join() === SECTIONS.join(), 'sections come back in menu order, empty ones included');
ok(g.get('view')!.map(s => s.id).join() === 'reading-view,focus-mode,focus-unit,word-goal,typewriter,comments-visibility',
  'View: the writing-mode rows sit together, by order then label (absent order = 100)');
ok(g.get('page')!.map(s => s.id).join() === 'running,watermark', 'Page: header & footer, then watermark');
ok(g.get('tools')!.map(s => s.id).join() === 'command-palette,mystery', 'Tools: Find a command first, the unknown id after');
const tie = groupMenuItems([{ id: 'b', label: 'Same' }, { id: 'a', label: 'Same' }, { id: 'c', label: 'Apple' }] as S[], s => s.label);
ok(tie.get('tools')!.map(s => s.id).join() === 'c,a,b', 'equal order and label: id decides, so import order never shows');
const rev = groupMenuItems([...specs].reverse(), s => s.label);
ok(SECTIONS.every(s => rev.get(s)!.map(x => x.id).join() === g.get(s)!.map(x => x.id).join()), 'the same specs in reverse import order group identically');

// 6. how tall an open menu may be (main.ts fitMenu)
ok(menuMaxHeight({ viewTop: 0, viewHeight: 900, menuTop: 48 }) === 844, 'plain desktop: viewport bottom − menu top − 8px gap');
ok(menuMaxHeight({ viewTop: 0, viewHeight: 844, menuTop: 48, safeBottom: 34 }) === 754,
  'iPhone home indicator: the safe-area inset comes off too (the inline cap used to ignore it)');
ok(menuMaxHeight({ viewTop: 300, viewHeight: 400, menuTop: 348 }) === 344,
  'pinch-zoomed / keyboard open: the visual viewport bottom is offsetTop + height, in layout coordinates');
ok(menuMaxHeight({ viewTop: 300, viewHeight: 400, menuTop: 48 }) === 392,
  'a menu whose top has scrolled above the visual viewport is measured from the viewport top');
ok(menuMaxHeight({ viewTop: 0, viewHeight: 150, menuTop: 100, safeBottom: 34 }) === 120, 'never below 120px, so a short window still scrolls a few rows');
ok(menuMaxHeight({ viewTop: 0, viewHeight: 900, menuTop: 48, safeBottom: -20 }) === 844, 'a negative inset is ignored');

// 5. nothing lost
const all = [...g.values()].flat();
ok(all.length === specs.length && new Set(all.map(s => s.id)).size === specs.length, 'every spec appears exactly once');

console.log(`\n${checks - failures}/${checks} checks passed`);
if (failures) process.exit(1);
