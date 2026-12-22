// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
/**
 * WHAT YOU CAN ADD TO A PAGE, declared once: the families the top bar's insert
 * group shows, and the order the `/` menu lists.
 *
 * Slides' insert group is one button per KIND of thing (Text, Shape, Image,
 * Media, Table, Chart, Code, then Comment). A kind with variants opens a small
 * menu of them, and a kind with one member inserts it directly. Spaces takes
 * that shape: Text ▾, Image ▾, Table, Chart, View ▾, Code, Embed, then Comment.
 * The bar group and `/` both read this table, so the two can never offer
 * different families, orders or names.
 *
 * A family whose block type this build does not have is left out, and so is
 * any member whose type is missing. A family left with ONE member becomes a
 * plain button. So when Chart or Embed exists on a build, it appears in its
 * place, and when maths joins Code, Code grows a menu, without any change
 * here. The diagram block will be ONE more entry, between View and Code.
 *
 * Labels are ENGLISH, the catalog keys: callers t() them at render time, never
 * here (a module-level t() freezes the string before the locale is known).
 */
import type { Block } from './model'
import type { IconName } from './icons'
import { SPEC, MENU_SPECS } from './blocks.ts'
import { VIEW_LAYOUTS } from './fields.ts'
import { TOC_FALLBACK, plainOf } from './nav.ts'
import { escText } from './sanitize.ts'
import { t } from './i18n.ts'

export interface InsertItem {
  /** unique within the table: the type, or `type:variant` */
  key: string
  type: string
  label: string
  hint: string
  icon: IconName
  /** after the type's own init: the variant (a view's layout, a clip's kind) */
  init?: (b: Block) => void
  /** a rule before this member in the family's menu */
  rule?: boolean
}

export interface InsertFamily {
  id: string
  /** the button's label (English) */
  label: string
  icon: IconName
  /** the button's tooltip and accessible name (English) */
  tip: string
  items: InsertItem[]
}

type Entry = string | (Partial<InsertItem> & { type: string; when?: () => boolean })

/**
 * A saved view of the issues, in one layout. `board` is the absent key.
 * Written `label:`/`hint:` so build-spaces-i18n.mjs sweeps them for the catalogs.
 */
const view = ({ layout, label, hint }: { layout: string; label: string; hint: string }): Entry => ({
  type: 'view', key: `view:${layout}`, label, hint,
  init: (b) => {
    if (layout === 'board') delete (b as { layout?: unknown }).layout
    else (b as { layout?: unknown }).layout = layout
  },
  when: () => (VIEW_LAYOUTS as readonly string[]).includes(layout),
})

/**
 * A toggle heading of one level: the heading type with `toggle` set, born open
 * like a toggle (an absent `open` reads as shut). As a Turn into row, setType
 * then runs sections.ts applyToggleHeading, which takes a converted heading's
 * section with it. Written `label:`/`hint:` for the catalog sweep, like `view`.
 */
const toggleHeading = ({ level, label, hint }: { level: 1 | 2 | 3; label: string; hint: string }): Entry => ({
  type: `h${level}`, key: `h${level}:toggle`, label, hint, icon: `th${level}` as IconName,
  init: (b) => { b.toggle = true; if (b.open === undefined) b.open = true },
})

const TABLE: Array<Omit<InsertFamily, 'items'> & { items: Entry[] }> = [
  {
    id: 'text', label: 'Text', icon: 'text',
    tip: 'Add text — a heading, a list, a quote, a callout or a divider',
    items: [
      'p', 'h1', 'h2', 'h3', 'quote', 'callout', 'toggle',
      // A TOGGLE HEADING is a heading with `toggle` (model.ts) — a variant of
      // its type, like a clip's kind, so it is a row here and not a type in
      // the registry. Beside the toggle, its nearest kind. The hint is the
      // shortcut: `> ` then `# ` (sections.ts toggleHeadingTrigger).
      toggleHeading({ level: 1, label: 'Toggle heading 1', hint: '> #' }),
      toggleHeading({ level: 2, label: 'Toggle heading 2', hint: '> ##' }),
      toggleHeading({ level: 3, label: 'Toggle heading 3', hint: '> ###' }),
      'bullet', 'number', 'todo', 'divider',
      // the page's headings as links — written in the author's language as its
      // fallback line, which is what a build without the type shows (nav.ts).
      // ONLY ON AN EMPTY LINE: "Turn into" runs this on a block that has words
      // in it, and overwriting them threw the paragraph away; kept, they are
      // the fallback, and turning the block back gives them back.
      { type: 'toc', init: (b) => { if (!plainOf(b.html)) b.html = escText(t(TOC_FALLBACK)) } },
      // BLOCKS SIDE BY SIDE (columns.ts), behind a rule: a layout, not a kind
      // of text. The count is the KEY's suffix, which the editor reads back
      // (columns.ts countFromKey) — a layout is several blocks, so it cannot
      // be made by `init` on one. Notion offers two to five; four is where a
      // 720px measure stops being readable, and five stays reachable by drag.
      { type: 'columns', key: 'columns:2', label: '2 columns', hint: 'Blocks side by side', rule: true },
      { type: 'columns', key: 'columns:3', label: '3 columns', hint: 'Blocks side by side' },
      { type: 'columns', key: 'columns:4', label: '4 columns', hint: 'Blocks side by side' },
    ],
  },
  {
    id: 'image', label: 'Image', icon: 'image',
    tip: 'Add an image, a video, audio or a card',
    items: [
      'image',
      { type: 'media', key: 'media:video', label: 'Video', hint: 'Plays in the page', init: (b) => { b.kind = 'video' } },
      { type: 'media', key: 'media:audio', label: 'Audio', hint: 'Plays in the page', init: (b) => { b.kind = 'audio' } },
      // what the dialog that fills it is called, and what it is
      { type: 'link', label: 'Link card', rule: true },
      'pagelink',
      // another page's content, kept in step — beside the link to a page, its
      // nearest kind. Not a bar button of its own: one more labelled button
      // tips the bar out of slides' width at 1440 (the chrome rig measures it)
      'embed',
    ],
  },
  {
    id: 'table', label: 'Table', icon: 'table',
    tip: 'Add a table — edit the cells in place',
    items: ['table'],
  },
  // THE CHART FAMILY was planned here as a bar button of its own. Interim
  // (2026-10-10), exactly as Embed sits in Image ▾: one more button tips the
  // bar out of slides' width at 1440, so the chart of progress rides in View ▾
  // instead, behind a rule — it charts the same issues the views show. When
  // the bar has room, it comes back as a family with id 'chart'.
  {
    id: 'view', label: 'View', icon: 'board',
    tip: 'Add a view of the issues in this space — a board, a list, a table or a gallery',
    items: [
      view({ layout: 'board', label: 'Board', hint: 'Issues in columns' }),
      view({ layout: 'list', label: 'List', hint: 'Issues, one to a line' }),
      view({ layout: 'table', label: 'Table view', hint: 'Issues in rows and columns' }),
      view({ layout: 'gallery', label: 'Gallery', hint: 'Issues as cards' }),
      view({ layout: 'calendar', label: 'Calendar', hint: 'Issues on their dates' }),
      view({ layout: 'gantt', label: 'Timeline', hint: 'Issues across time' }),
      view({ layout: 'workload', label: 'Workload', hint: 'Issues by person' }),
      // the issues over TIME, from the record the file keeps of itself
      // (charts.ts): not a view of the pages, so a rule sets it apart
      { type: 'chart', rule: true },
      // not a view of the issues but a surface you arrange by hand — the
      // diagram family will be its home when it exists
      { type: 'canvas', rule: true },
    ],
  },
  // THE DIAGRAM BLOCK: a flowchart written in Mermaid, drawn in the page and
  // carried into a deck as real shapes and connectors (diagram/, todeck.ts).
  {
    id: 'diagram', label: 'Diagram', icon: 'diagram',
    tip: 'Add a diagram — a flowchart you write in Mermaid',
    items: ['diagram'],
  },
  {
    id: 'code', label: 'Code', icon: 'code',
    tip: 'Add a code block or an equation',
    items: ['code', 'math'],
  },
]

/** The families this build can offer, each with the members it has. */
export function insertFamilies(): InsertFamily[] {
  const out: InsertFamily[] = []
  for (const f of TABLE) {
    const items: InsertItem[] = []
    for (const e of f.items) {
      const x = typeof e === 'string' ? { type: e } : e
      const spec = SPEC.get(x.type)
      if (!spec || spec.unlisted) continue
      if ('when' in x && x.when && !x.when()) continue
      items.push({
        key: x.key ?? x.type, type: x.type,
        label: x.label ?? spec.label, hint: x.hint ?? spec.hint, icon: x.icon ?? spec.icon,
        init: x.init, rule: x.rule && items.length > 0,
      })
    }
    if (items.length) out.push({ id: f.id, label: f.label, icon: f.icon, tip: f.tip, items })
  }
  return out
}

/** Every member in family order — the `/` menu's list. */
export function insertItems(): InsertItem[] {
  return insertFamilies().flatMap((f) => f.items)
}

/**
 * How a LIST of the families is sectioned (the `/` menu, the folded ⋯): a
 * family with variants under its own caption, and a run of one-member families
 * set apart by a rule — a caption reading "Table" over a row reading "Table"
 * says nothing twice.
 */
export interface InsertSection { caption?: string; rule?: boolean; items: InsertItem[] }
export function insertSections(): InsertSection[] {
  const out: InsertSection[] = []
  let run: InsertSection | null = null
  for (const f of insertFamilies()) {
    if (f.items.length > 1) {
      run = null
      out.push({ caption: f.label, items: f.items })
    } else {
      if (!run) { run = { rule: out.length > 0, items: [] }; out.push(run) }
      run.items.push(...f.items)
    }
  }
  return out
}

/** Listed block types no family places: the rig holds this to empty. */
export function unplacedTypes(): string[] {
  const placed = new Set(insertItems().map((i) => i.type))
  return MENU_SPECS.map((s) => s.type).filter((t) => !placed.has(t))
}
