// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The command palette's REGISTRY and MATCHER — ⌘K / ⇧⌘P (paletteui.ts draws it).
//
// Dash's surface is wide — pivot, chart, story, dashboard, find, freeze, sort,
// conditional formats, validation, CSV and Excel both ways, print, sharing,
// version history — and most of it sits one or two menus deep. The palette is
// slides' ⌘K (slides/src/editor/commands.ts), ported: type a few letters of
// what you want, Enter runs it.
//
// A COMMAND IS A ROUTE, NEVER A SECOND IMPLEMENTATION. Every entry below names
// the door it goes through, and that door is the one the menu or the key
// already uses:
//
//   { act }   the bar or menu button with that `data-act` is CLICKED. So the
//             palette inherits the button's gating (tabs.ts `ACTIONS` greys
//             it, with a reason, on the wrong kind of sheet), and whatever the
//             button does next — a dialog, a download, a refusal banner — is
//             exactly what it does from the bar, because it IS the bar.
//   { key }   the chord is dispatched as a keydown at the focused grid, so it
//             runs through `keyToAction` and whichever listener owns that verb
//             (find.ts, tabs.ts, main.ts's fill/paste special/text to
//             columns). The shortcut chip beside it is that same chord.
//   { hook }  a verb with no button and no key of its own — freeze, sort, the
//             panel's sections, a new sheet of a given kind. main.ts supplies
//             each hook as a call to the SAME function the panel, the column
//             menu or the tab strip calls (`freezeThroughPatch`,
//             `grid.addSort`, `panels.reveal`, the ＋ tab's own menu rows).
//
// The table is PLAIN DATA — no functions, no imports inside it — because two
// rigs read it without a DOM: scripts/test-dash-palette.ts checks every route
// lands on something real, and scripts/test-dash-i18n.ts evaluates the literal
// to sweep its labels into the catalogs (a label is translated at RENDER time,
// so a regex for `t('…')` cannot see it).
//
// SEARCH SPEAKS TWO LANGUAGES. A command matches its label in the reader's
// locale AND its English label, aliases and id: a Japanese reader who learned
// "freeze" from Excel's English ribbon still finds 固定, and the reverse.

import { t } from './i18n.ts'

/** A key press, in the shape select.ts's map reads and help.ts draws. */
export interface Chord {
  key: string
  /** ⌘ on a Mac, ctrl elsewhere — the map folds them */
  mod?: boolean
  shift?: boolean
  alt?: boolean
}

/** Verbs with no bar button and no key — main.ts supplies each one. */
export const HOOK_IDS = [
  'settings', 'versionHistory', 'startEmpty', 'saveNew', 'setPassword',
  'newDataset', 'newSpreadsheet',
  'freeze', 'unfreeze', 'sortAsc', 'sortDesc', 'filter',
  'condFmt', 'validation', 'goLive', 'nextChart', 'importList', 'dayOrder',
] as const
export type HookId = (typeof HOOK_IDS)[number]

export type Route = { act: string } | { key: Chord } | { hook: HookId }

export interface CommandSpec {
  id: string
  /** English source string; shown through t() at render time */
  label: string
  /** other words people reach for (English; Excel's, Sheets', Airtable's) */
  aliases?: string[]
  route: Route
  /** the shortcut to show, when the route is not itself a key */
  chord?: Chord
  /**
   * The select.ts action signature `chord` produces, when the map owns it.
   * The rig asserts the map still answers that, so a chip cannot advertise a
   * key that has been rebound to something else.
   */
  sig?: string
  /** only on a dataset sheet (the kinds rule tabs.ts writes for the bar) */
  table?: boolean
  /** changes the document — refused, with the read-only sentence, when locked */
  write?: boolean
}

/**
 * Every command, in the order an empty palette lists them (recently used
 * first, then this order). Grouped by what a reader is doing: making things,
 * the data in front of them, the file, the app.
 */
export const COMMANDS: readonly CommandSpec[] = [
  // --- make something
  { id: 'new-dataset', label: 'New dataset', aliases: ['insert sheet', 'add sheet', 'new table', 'new tab', 'new sheet'], route: { hook: 'newDataset' }, write: true },
  { id: 'new-spreadsheet', label: 'New spreadsheet', aliases: ['insert sheet', 'add sheet', 'new worksheet', 'new tab', 'new sheet'], route: { hook: 'newSpreadsheet' }, write: true },
  { id: 'formula', label: 'Add a formula column', aliases: ['computed column', 'calculated field', 'fx'], route: { act: 'formula' } },
  { id: 'chart', label: 'Chart the selection', aliases: ['insert chart', 'graph', 'plot', 'visualize'], route: { act: 'chart' } },
  { id: 'next-chart', label: 'Go to the next chart on this sheet', aliases: ['select chart', 'edit chart', 'chart keyboard'], route: { hook: 'nextChart' }, chord: { key: '5', mod: true, alt: true } },
  { id: 'pivot', label: 'Summarise this sheet as a pivot table', aliases: ['pivot table', 'summarize', 'group by', 'crosstab'], route: { act: 'pivot' } },
  { id: 'dashboard', label: 'Show or hide the dashboard', aliases: ['dashboard', 'interface', 'report'], route: { act: 'dashboard' } },
  { id: 'story', label: 'Build a data story from saved views', aliases: ['story', 'presentation', 'slides'], route: { act: 'story' } },
  { id: 'comment', label: 'Comment', aliases: ['note', 'add comment', 'annotate'], route: { act: 'comment' }, chord: { key: 'm', mod: true, alt: true } },

  // --- the data in front of the reader
  { id: 'find', label: 'Find', aliases: ['search', 'find and replace', 'replace', 'look up'], route: { key: { key: 'f', mod: true } } },
  { id: 'select-all', label: 'Select all', route: { key: { key: 'a', mod: true } } },
  { id: 'fill-down', label: 'Fill down', aliases: ['copy down'], route: { key: { key: 'd', mod: true } }, write: true },
  { id: 'lines', label: 'Rows and columns…', aliases: ['freeze panes', 'unfreeze panes', 'hide row', 'hide column', 'unhide', 'show hidden', 'insert or delete', 'insert row', 'insert column', 'delete row', 'delete column', 'add row', 'add column', 'remove row', 'remove column'], route: { act: 'lines' }, write: true },
  { id: 'paste-special', label: 'Paste special…', aliases: ['paste values', 'transpose'], route: { key: { key: 'v', mod: true, shift: true } }, write: true },
  { id: 'text-to-columns', label: 'Split into columns…', aliases: ['text to columns', 'split text', 'delimiter'], route: { key: { key: 'd', mod: true, shift: true } }, write: true },
  { id: 'sort-asc', label: 'Sort A → Z', aliases: ['sort ascending', 'order'], route: { hook: 'sortAsc' }, table: true },
  { id: 'sort-desc', label: 'Sort Z → A', aliases: ['sort descending', 'order'], route: { hook: 'sortDesc' }, table: true },
  { id: 'filter', label: 'Sort and filter…', aliases: ['filter', 'autofilter', 'hide rows'], route: { hook: 'filter' } },
  { id: 'freeze', label: 'Freeze up to this column', aliases: ['freeze panes', 'freeze columns', 'lock columns', 'pin columns'], route: { hook: 'freeze' }, table: true, write: true },
  { id: 'unfreeze', label: 'Unfreeze columns', aliases: ['unfreeze panes', 'unlock columns'], route: { hook: 'unfreeze' }, table: true, write: true },
  { id: 'cond-format', label: 'Conditional formatting', aliases: ['highlight cells', 'color scale', 'rules'], route: { hook: 'condFmt' } },
  { id: 'validation', label: 'Validation', aliases: ['data validation', 'dropdown list', 'allowed values'], route: { hook: 'validation' } },
  { id: 'day-order', label: 'How days like 3/4/2026 are typed…', aliases: ['date order', 'day first', 'month first', 'date format'], route: { hook: 'dayOrder' }, write: true },
  { id: 'next-sheet', label: 'Next sheet', aliases: ['next tab'], route: { key: { key: 'PageDown', mod: true } } },
  { id: 'prev-sheet', label: 'Previous sheet', aliases: ['previous tab'], route: { key: { key: 'PageUp', mod: true } } },
  { id: 'toggle-tabs', label: 'Show or hide the sheet tabs', aliases: ['sheets panel'], route: { key: { key: '[' } } },
  { id: 'toggle-panel', label: 'Show or hide the properties panel', aliases: ['inspector', 'format panel'], route: { key: { key: ']' } } },

  // --- the file
  { id: 'undo', label: 'Undo', route: { act: 'undo' }, chord: { key: 'z', mod: true }, sig: 'undo' },
  { id: 'redo', label: 'Redo', route: { act: 'redo' }, chord: { key: 'z', mod: true, shift: true }, sig: 'redo' },
  { id: 'save', label: 'Save', aliases: ['write', 'keep'], route: { act: 'save' }, chord: { key: 's', mod: true }, sig: 'save' },
  { id: 'import-csv', label: 'Import CSV…', aliases: ['open csv', 'tsv', 'load data'], route: { act: 'import' } },
  { id: 'export-csv', label: 'Export CSV', aliases: ['download csv', 'save as csv'], route: { act: 'export' } },
  { id: 'import-xlsx', label: 'Import Excel…', aliases: ['open xlsx', 'open excel', 'load workbook'], route: { act: 'import-xlsx' } },
  { id: 'export-xlsx', label: 'Export Excel', aliases: ['download xlsx', 'save as excel'], route: { act: 'export-xlsx' } },
  { id: 'import-list', label: 'What the last Excel import changed', aliases: ['import report', 'what was lost'], route: { hook: 'importList' } },
  { id: 'print', label: 'Print…', aliases: ['pdf', 'save as pdf', 'page setup'], route: { act: 'print' }, chord: { key: 'p', mod: true } },
  { id: 'share', label: 'Share', aliases: ['collaborate', 'invite', 'people', 'live'], route: { act: 'share' } },
  { id: 'go-live', label: 'Go live', aliases: ['start live session', 'collaborate', 'real time'], route: { hook: 'goLive' } },
  { id: 'version-history', label: 'Version history…', aliases: ['revisions', 'restore', 'history', 'recover'], route: { hook: 'versionHistory' } },
  { id: 'save-new', label: 'Save as new workbook…', aliases: ['duplicate as new workbook', 'fork', 'new copy'], route: { hook: 'saveNew' }, write: true },
  { id: 'set-password', label: 'Set a password…', aliases: ['save with password', 'encrypt with password', 'protect', 'lock'], route: { hook: 'setPassword' }, write: true },
  { id: 'start-from-scratch', label: 'Start empty', aliases: ['start from scratch', 'new workbook', 'clear all', 'blank'], route: { hook: 'startEmpty' }, write: true },

  // --- the app
  { id: 'about', label: 'About this workbook', aliases: ['properties', 'info', 'version'], route: { act: 'about' } },
  { id: 'settings', label: 'Settings', aliases: ['preferences', 'options', 'theme', 'dark mode', 'language'], route: { hook: 'settings' } },
  { id: 'shortcuts', label: 'Keyboard shortcuts', aliases: ['help', 'keys', 'hotkeys'], route: { act: 'help' }, chord: { key: '?' }, sig: 'help' },
]

/**
 * Subsequence score, slides' rule: every query character must appear in
 * order; runs and word starts score higher; -1 = no match. A query that is a
 * plain SUBSTRING scores a bonus on top, so "csv" ranks "Export CSV" above a
 * label that merely scatters c…s…v across three words.
 */
export function fuzzy(query: string, text: string): number {
  const q = query.toLowerCase().replace(/\s+/g, '')
  const s = text.toLowerCase()
  if (!q) return 0
  let score = 0, at = -1, run = 0
  for (const ch of q) {
    const i = s.indexOf(ch, at + 1)
    if (i < 0) return -1
    run = i === at + 1 ? run + 1 : 0
    score += 1 + run * 2 + (i === 0 || /[\s\-—·(▸/→]/.test(s[i - 1]) ? 3 : 0)
    at = i
  }
  const whole = query.toLowerCase().trim()
  if (whole && s.includes(whole)) score += whole.length * 2
  return score - s.length * 0.01
}

/** How well a command answers `query`, in either language. -1 = it does not. */
export function scoreCommand(c: CommandSpec, query: string, tr: (s: string) => string = t): number {
  const local = tr(c.label)
  let best = Math.max(fuzzy(query, local), fuzzy(query, c.label))
  for (const a of c.aliases ?? []) best = Math.max(best, fuzzy(query, a) - 1)
  return Math.max(best, fuzzy(query, c.id.replace(/-/g, ' ')) - 1)
}

/**
 * The palette's order for a query: matches by score; with no query, the
 * recently used first and then the registry's own order. Ties keep registry
 * order (Array.prototype.sort is stable).
 */
export function rank<C extends CommandSpec>(
  cmds: readonly C[], query: string, recent: readonly string[] = [], tr: (s: string) => string = t,
): C[] {
  if (!query.trim()) {
    const r = (c: C): number => { const i = recent.indexOf(c.id); return i < 0 ? 1e9 : i }
    return [...cmds].sort((a, b) => r(a) - r(b))
  }
  return cmds
    .map((c) => ({ c, s: scoreCommand(c, query, tr) }))
    .filter((x) => x.s >= 0)
    .sort((a, b) => b.s - a.s)
    .map((x) => x.c)
}

/** The recently-used list after running `id`: it moves to the front, eight kept. */
export function bumpRecent(recent: readonly string[], id: string): string[] {
  return [id, ...recent.filter((x) => x !== id)].slice(0, 8)
}

/** The chord a command shows beside its name, if any. */
export function chordOf(c: CommandSpec): Chord | null {
  if ('key' in c.route) return c.route.key
  return c.chord ?? null
}
