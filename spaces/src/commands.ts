// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// EVERY COMMAND THE APP OFFERS, declared once — the registry the command
// palette (palette.ts) reads, and that any other surface can adopt later (a
// context menu, rebindable keys, the ? sheet).
//
// Slides keeps the same idea in slides/src/editor/commands.ts: one list, three
// readers. Spaces' commands had grown up in five homes instead — the bar's
// insert group, the block menu, the page ⋯, Save ▾ and the keydown handler —
// and the only way to find one was to know which home it lived in. Obsidian's
// answer is a palette that lists everything by name; this is that list.
//
// WHAT A COMMAND IS: an id (stable — the reader's recent list stores it), an
// English label and section (catalogue keys, translated when painted, never
// here), an icon, the shortcut that also runs it, and two predicates — `edits`
// (it changes the document, so it is off in a read-only file, in reading view
// and in a sealed copy) and `enabled` (anything more particular: no caret
// block, an archived page, no password to change). `run` does it, through the
// host — the editor's narrow contract, so this file holds no DOM and runs in a
// node rig.
//
// LABELS ARE FUNCTIONS OF `t` — `label: (t) => t(<the English>)`. Called with the
// real t() they paint in the reader's language; called with the identity they
// give the English key, which the fuzzy match also tries so an English habit
// still finds a command in a translated interface. Written that way, every
// key is a literal call of t, which is what build-spaces-i18n.mjs sweeps — a
// bare string label would reach the palette through a variable and ship
// untranslated in all eight languages (the bug the sweep's own comment
// records for the block specs).
//
// Nothing here is written into the document except by a command's own run,
// and every such write is ONE store.commit, so one command is one ⌘Z and the
// CRDT sees an ordinary edit.

import type { SpacesDoc, Page, Block } from './model'
import type { Store } from './store'
import type { IconName } from './icons'
import type { InsertItem } from './inserts.ts'
import { insertItems } from './inserts.ts'
import { SPEC } from './blocks.ts'
import { moveTargets } from './pageops.ts'
import { livePages } from './trash.ts'

/** t(), or the identity for the English key. */
export type Say = (key: string, vars?: Record<string, string | number>) => string

export type Section =
  | 'Turn into' | 'Insert' | 'Block' | 'Page' | 'Width' | 'Document' | 'View' | 'Go' | 'Edit' | 'Help'

/**
 * Whether a row SHOWS its section before its name. "Turn into Heading 2" and
 * "Page Rename" read as one phrase; the Go section's names already say where
 * they go ("Go to page…", "Back", "Today's journal"), and "Go Go to page…"
 * says it twice. Unshown, the section still groups the registry.
 */
export const shownSection = (s: Section): boolean => s !== 'Go'

/** The section's name — literal t() calls, so the sweep sees every one. */
export function sectionLabel(s: Section, t: Say): string {
  switch (s) {
    case 'Turn into': return t('Turn into')
    case 'Insert': return t('Insert')
    case 'Block': return t('Block')
    case 'Page': return t('Page')
    case 'Width': return t('Width')
    case 'Document': return t('Document')
    case 'View': return t('View')
    case 'Go': return t('Go')
    case 'Edit': return t('Edit')
    case 'Help': return t('Help')
  }
}

/** One row of a second step: a page to go to, a place to move a page to. */
export interface PickItem {
  id: string
  label: string
  /** a muted second part — the page's parents, "archived" */
  detail?: string
  icon?: IconName
}

export interface PickOpts {
  /** the command this step belongs to, shown before the query */
  title?: string
  placeholder: string
  items: PickItem[]
  onPick: (id: string) => void
}

/**
 * The file's own commands (doccmds.ts), handed over by the palette rather than
 * imported here: doccmds pulls in the menus, and this module stays loadable by
 * a node rig.
 */
export interface DocCommands {
  encrypted(): boolean
  saveCopy(): void
  duplicate(): void
  exportMarkdown(): void
  exportSpace(): void
  exportPageMarkdown(): void
  exportPage(format: 'html' | 'docx'): void
  exportDeck(): void
  password(): void
  removePassword(): void
  history(): void
  fileHistory(): void
  copyJson(): void
  replaceJson(): void
  startEmpty(): void
  importMarkdown(): void
}

/**
 * What a command can reach. The editor builds it (editor.ts `cmdHost`); every
 * member is one call into something the app already does, so a command and
 * the button it mirrors can never do two different things.
 */
export interface CommandHost {
  readonly store: Store
  /** the page in view cannot be written on: reading view, or in the Trash */
  readonly reading: boolean
  /** the reading view itself, whatever page is up */
  readonly readingMode: boolean
  readonly sealed: boolean
  /** the block the caret was in when the palette opened, on this page */
  readonly blockId: string | null
  insertItem(item: InsertItem): void
  setType(id: string, type: string): void
  duplicateBlock(id: string): void
  moveBlockBefore(id: string, target: string): void
  moveBlockAfter(id: string, target: string): void
  deleteBlock(id: string): void
  blockMenu(id: string): void
  /** a comment thread on the block, or on the page with none */
  comment(blockId?: string): void
  newPage(parent?: string): void
  newIssue(): void
  renamePage(id: string): void
  deletePage(id: string): void
  makeIssue(id: string): void
  saveAsTemplate(id: string): void
  templates(): void
  pageDesign(id: string): void
  /** ctxmenu.ts: a copy of the page and its subpages, beside it */
  duplicatePage(id: string): void
  isFavorite(id: string): boolean
  toggleFavorite(id: string): void
  openBeside(id: string): void
  toggleSplit(): void
  openUpcoming(): void
  openTypes(): void
  openTrash(): void
  present(): void
  reparentPage(id: string, parent: string): void
  pageLabel(page: Page): string
  save(): void
  print(): void
  readingCopy(): void
  toggleReading(): void
  togglePane(): void
  toggleInsp(): void
  toggleDark(): void
  openGraph(): void
  openSearch(query?: string): void
  openFind(): void
  openJournal(): void
  stepJournal(n: number): void
  goToPage(id: string): void
  openHelp(): void
  openAbout(): void
  /** is the entry before this one a page of THIS space? (palette.ts) */
  canGoBack(): boolean
  languages(): Array<{ code: string; label: string }>
  chooseLanguage(code: string): void
  repaint(): void
  notice(msg: string): void
  t: Say
  doc: DocCommands
  /** a second step in the palette: choose one of these */
  pick(o: PickOpts): void
}

export interface Command {
  id: string
  label: (t: Say) => string
  section: Section
  icon: IconName
  /** the shortcut that also runs it, as parts for menus.ts keys() */
  keys?: string[]
  /** words it answers to that are not in its name: the type key, the markdown */
  keywords?: string[]
  /** changes the document: off when read-only, in reading view, sealed */
  edits?: boolean
  /** edits the SPACE, not the page in view, so a page in the Trash being open
   *  does not turn it off: undo above all, which takes the delete back */
  space?: boolean
  enabled?: (h: CommandHost) => boolean
  run: (h: CommandHost) => void
}

export type OffWhy = 'reading' | 'readonly' | 'here'

/** Why a command is off, or null when it runs. */
export function offReason(c: Command, h: CommandHost): OffWhy | null {
  if (c.edits) {
    if (h.sealed || h.readingMode) return 'reading'
    if (h.store.readOnly) return 'readonly'
    if (h.reading && !c.space) return 'here'
  }
  if (c.enabled && !c.enabled(h)) return 'here'
  return null
}

/** The reason, said — literal t() calls, for the sweep. */
export function offLabel(why: OffWhy, t: Say): string {
  return why === 'reading' ? t('Off in reading view') : why === 'readonly' ? t('Read-only') : t('Not available now')
}

// ---- helpers the commands share --------------------------------------------

const caretBlock = (h: CommandHost): Block | undefined =>
  h.blockId ? h.store.page?.blocks.find((b) => b.id === h.blockId) : undefined

/** The block's siblings and where it stands among them — a block steps past
 *  its siblings only, so a child never jumps out of its parent (editor.ts
 *  blockActions makes the same ruling). */
function siblings(h: CommandHost): { id: string; sibs: Block[]; at: number } | null {
  const b = caretBlock(h)
  const page = h.store.page
  if (!b || !page) return null
  const sibs = page.blocks.filter((x) => x.parent === b.parent)
  return { id: b.id, sibs, at: sibs.findIndex((x) => x.id === b.id) }
}

/** The types a text block can be turned into, in the / menu's order. */
const TURN_TYPES = ['p', 'h1', 'h2', 'h3', 'bullet', 'number', 'todo', 'toggle', 'callout', 'quote', 'code']

const isText = (b: Block | undefined): boolean =>
  !!b && !!SPEC.get(b.type)?.text && TURN_TYPES.includes(b.type)

/** "Parent › Child" for a page's place in the tree, or '' at the top. */
export function pagePath(doc: SpacesDoc, page: Page, label: (p: Page) => string): string {
  const byId = new Map(doc.pages.map((p) => [p.id, p]))
  const parts: string[] = []
  const seen = new Set([page.id])
  for (let p = page.parent ? byId.get(page.parent) : undefined; p && !seen.has(p.id); p = p.parent ? byId.get(p.parent) : undefined) {
    seen.add(p.id)
    parts.unshift(label(p))
  }
  return parts.join(' › ')
}

/** Set a page's width; the default is an ABSENT key, as the page ⋯ writes it. */
function setWidth(h: CommandHost, v: 'normal' | 'wide' | 'full'): void {
  const id = h.store.pageId
  h.store.commit(() => {
    const pg = h.store.index.page.get(id)
    if (!pg) return
    if (v === 'normal') delete pg.width
    else pg.width = v
  }, { scope: 'doc' })
  h.repaint()
}

/** The pages, for a pick step: tree order, each with its place in the tree. */
function pageItems(h: CommandHost): PickItem[] {
  const doc = h.store.doc
  return livePages(doc)
    .map((p) => {
      const path = pagePath(doc, p, (x) => h.pageLabel(x))
      const detail = [path, p.archived ? h.t('archived') : ''].filter(Boolean).join(' · ')
      return { id: p.id, label: h.pageLabel(p), detail: detail || undefined, icon: 'page' as const }
    })
}

const onPage = (h: CommandHost): boolean => !!h.store.page

// ---- the registry -----------------------------------------------------------

/**
 * Every command, in the order an empty palette lists them after the recent
 * ones. Built on call — the insert list depends on which block types this
 * build has (inserts.ts), and nothing here may call t() at module scope.
 */
export function allCommands(): Command[] {
  const out: Command[] = []

  // TURN INTO before INSERT: with a block in hand, "h2" means "make this a
  // heading" far more often than "add a heading below it", and a tie in the
  // ranking keeps registry order.
  for (const type of TURN_TYPES) {
    const spec = SPEC.get(type)
    if (!spec) continue
    out.push({
      id: `turn:${type}`, section: 'Turn into', icon: spec.icon,
      label: (t) => t(spec.label),
      keywords: [type, spec.hint],
      edits: true,
      enabled: (h) => { const b = caretBlock(h); return isText(b) && b!.type !== type },
      run: (h) => { if (h.blockId) h.setType(h.blockId, type) },
    })
  }

  for (const item of insertItems()) {
    out.push({
      id: `insert:${item.key}`, section: 'Insert', icon: item.icon,
      label: (t) => t(item.label),
      keywords: [item.type, item.hint],
      edits: true, enabled: onPage,
      run: (h) => h.insertItem(item),
    })
  }

  out.push(
    { id: 'block:options', section: 'Block', icon: 'menu', label: (t) => t('Block options…'), keys: ['mod', '/'],
      enabled: (h) => !!caretBlock(h), edits: true, run: (h) => { if (h.blockId) h.blockMenu(h.blockId) } },
    { id: 'block:duplicate', section: 'Block', icon: 'copy', label: (t) => t('Duplicate'), edits: true,
      enabled: (h) => !!caretBlock(h), run: (h) => { if (h.blockId) h.duplicateBlock(h.blockId) } },
    { id: 'block:up', section: 'Block', icon: 'up', label: (t) => t('Move up'), edits: true,
      enabled: (h) => (siblings(h)?.at ?? 0) > 0,
      run: (h) => { const s = siblings(h); if (s && s.at > 0) h.moveBlockBefore(s.id, s.sibs[s.at - 1].id) } },
    { id: 'block:down', section: 'Block', icon: 'down', label: (t) => t('Move down'), edits: true,
      enabled: (h) => { const s = siblings(h); return !!s && s.at >= 0 && s.at < s.sibs.length - 1 },
      run: (h) => { const s = siblings(h); if (s && s.at >= 0 && s.at < s.sibs.length - 1) h.moveBlockAfter(s.id, s.sibs[s.at + 1].id) } },
    { id: 'block:comment', section: 'Block', icon: 'comment', label: (t) => t('Comment'), edits: true,
      enabled: (h) => !!caretBlock(h), run: (h) => h.comment(h.blockId ?? undefined) },
    { id: 'block:delete', section: 'Block', icon: 'trash', label: (t) => t('Delete'), edits: true,
      enabled: (h) => !!caretBlock(h), run: (h) => { if (h.blockId) h.deleteBlock(h.blockId) } },
  )

  out.push(
    { id: 'page:new', section: 'Page', icon: 'page', label: (t) => t('New page'), keys: ['alt', 'mod', 'N'], edits: true, space: true,
      run: (h) => h.newPage() },
    { id: 'page:new-inside', section: 'Page', icon: 'plus', label: (t) => t('New page inside'), edits: true,
      keywords: ['subpage', 'child'], enabled: onPage, run: (h) => h.newPage(h.store.pageId) },
    { id: 'page:issue-new', section: 'Page', icon: 'board', label: (t) => t('New issue'), keys: ['shift', 'mod', 'I'], edits: true,
      run: (h) => h.newIssue() },
    { id: 'page:templates', section: 'Page', icon: 'copy', label: (t) => t('Templates…'), edits: true, space: true, run: (h) => h.templates() },
    { id: 'page:duplicate', section: 'Page', icon: 'copy', label: (t) => t('Duplicate page'), edits: true, keywords: ['copy', 'clone'],
      enabled: onPage,
      // the page tree's own Duplicate (ctxmenu.ts): subpages come too
      run: (h) => h.duplicatePage(h.store.pageId) },
    { id: 'page:move', section: 'Page', icon: 'folder', label: (t) => t('Move page to…'), edits: true, keywords: ['reparent', 'nest'],
      enabled: onPage,
      run: (h) => {
        const id = h.store.pageId
        // the same places the page tree's Move to… offers (pageops.ts)
        const to = new Set(moveTargets(h.store.tree(), h.store.doc.pages, id).map((r) => r.page.id))
        const top = h.store.page?.parent ? [{ id: '', label: h.t('Top level'), icon: 'panelLeft' as const }] : []
        h.pick({
          title: h.t('Move page to…'),
          placeholder: h.t('Find a page…'),
          items: [...top, ...pageItems(h).filter((p) => to.has(p.id))],
          onPick: (to) => { h.reparentPage(id, to); h.repaint() },
        })
      } },
    { id: 'page:favorite', section: 'Page', icon: 'star', label: (t) => t('Add to favorites'), keys: ['shift', 'mod', 'F'],
      enabled: (h) => !!h.store.page && !h.isFavorite(h.store.pageId), run: (h) => h.toggleFavorite(h.store.pageId) },
    { id: 'page:unfavorite', section: 'Page', icon: 'star', label: (t) => t('Remove from favorites'), keys: ['shift', 'mod', 'F'],
      enabled: (h) => !!h.store.page && h.isFavorite(h.store.pageId), run: (h) => h.toggleFavorite(h.store.pageId) },
    { id: 'page:types', section: 'Page', icon: 'tag', label: (t) => t('Types…'), edits: true, space: true, run: (h) => h.openTypes() },
    { id: 'page:rename', section: 'Page', icon: 'edit', label: (t) => t('Rename'), edits: true, enabled: onPage,
      run: (h) => h.renamePage(h.store.pageId) },
    { id: 'page:issue', section: 'Page', icon: 'tag', label: (t) => t('Make this page an issue'), edits: true, enabled: onPage,
      run: (h) => h.makeIssue(h.store.pageId) },
    { id: 'page:template', section: 'Page', icon: 'copy', label: (t) => t('Save as template'), edits: true, enabled: onPage,
      run: (h) => h.saveAsTemplate(h.store.pageId) },
    { id: 'page:comment', section: 'Page', icon: 'comment', label: (t) => t('Comment on this page'), edits: true, enabled: onPage,
      run: (h) => h.comment() },
    { id: 'page:design', section: 'Page', icon: 'palette', label: (t) => t('Design…'), edits: true, enabled: onPage,
      run: (h) => h.pageDesign(h.store.pageId) },
    { id: 'page:archive', section: 'Page', icon: 'archive', label: (t) => t('Archive'), edits: true,
      enabled: (h) => !!h.store.page && !h.store.page.archived,
      run: (h) => { const id = h.store.pageId; h.store.commit(() => { const p = h.store.index.page.get(id); if (p) p.archived = true }); h.repaint() } },
    { id: 'page:unarchive', section: 'Page', icon: 'unarchive', label: (t) => t('Restore to the page list'), edits: true,
      enabled: (h) => !!h.store.page?.archived,
      run: (h) => { const id = h.store.pageId; h.store.commit(() => { const p = h.store.index.page.get(id); if (p) delete p.archived }); h.repaint() } },
    { id: 'page:delete', section: 'Page', icon: 'trash', label: (t) => t('Move to Trash'), edits: true, enabled: onPage, keywords: ['delete', 'remove'],
      run: (h) => h.deletePage(h.store.pageId) },
    { id: 'width:normal', section: 'Width', icon: 'widthNarrow', label: (t) => t('Column'), edits: true,
      enabled: (h) => !!h.store.page?.width, run: (h) => setWidth(h, 'normal') },
    { id: 'width:wide', section: 'Width', icon: 'widthWide', label: (t) => t('Wide'), edits: true,
      enabled: (h) => !!h.store.page && h.store.page.width !== 'wide', run: (h) => setWidth(h, 'wide') },
    { id: 'width:full', section: 'Width', icon: 'widthFull', label: (t) => t('Full width'), edits: true,
      enabled: (h) => !!h.store.page && h.store.page.width !== 'full', run: (h) => setWidth(h, 'full') },
  )

  // THE FILE'S COMMANDS, in Save ▾'s order (doccmds.ts SAVE_ORDER), plus Save
  // and Print, which live on the bar. Reading the file is never an edit; the
  // rows that rewrite it are.
  out.push(
    { id: 'doc:save', section: 'Document', icon: 'save', label: (t) => t('Save'), keys: ['mod', 'S'], run: (h) => h.save() },
    { id: 'doc:copy', section: 'Document', icon: 'copy', label: (t) => t('Save a copy…'), run: (h) => h.doc.saveCopy() },
    { id: 'doc:duplicate', section: 'Document', icon: 'plus', label: (t) => t('Save as new space…'), keywords: ['duplicate as new space'], run: (h) => h.doc.duplicate() },
    { id: 'doc:reading-copy', section: 'Document', icon: 'eye', label: (t) => t('Save a reading copy…'), keywords: ['publish', 'seal'],
      enabled: (h) => !h.sealed, run: (h) => h.readingCopy() },
    { id: 'doc:export-md', section: 'Document', icon: 'markdown', label: (t) => t('Export as Markdown…'), run: (h) => h.doc.exportMarkdown() },
    { id: 'doc:export-space', section: 'Document', icon: 'page', label: (t) => t('Export page as a space…'), enabled: onPage,
      run: (h) => h.doc.exportSpace() },
    { id: 'doc:export-page-md', section: 'Document', icon: 'markdown', label: (t) => t('Export page as Markdown…'), enabled: onPage,
      run: (h) => h.doc.exportPageMarkdown() },
    { id: 'doc:export-html', section: 'Document', icon: 'globe', label: (t) => t('Export page as HTML…'), enabled: onPage,
      run: (h) => h.doc.exportPage('html') },
    { id: 'doc:export-docx', section: 'Document', icon: 'page', label: (t) => t('Export page as Word (.docx)…'), enabled: onPage,
      run: (h) => h.doc.exportPage('docx') },
    { id: 'doc:export-deck', section: 'Document', icon: 'canvas', label: (t) => t('Export page as slides…'), enabled: onPage,
      run: (h) => h.doc.exportDeck() },
    { id: 'doc:print', section: 'Document', icon: 'print', label: (t) => t('Export PDF (print)'), keys: ['mod', 'P'], keywords: ['pdf'],
      run: (h) => h.print() },
    { id: 'doc:encrypt', section: 'Document', icon: 'lock', label: (t) => t('Set a password…'), keywords: ['encrypt with password', 'save with password'], edits: true, space: true,
      enabled: (h) => !h.doc.encrypted(), run: (h) => h.doc.password() },
    { id: 'doc:password', section: 'Document', icon: 'lock', label: (t) => t('Change password…'), edits: true, space: true,
      enabled: (h) => h.doc.encrypted(), run: (h) => h.doc.password() },
    { id: 'doc:unencrypt', section: 'Document', icon: 'lock', label: (t) => t('Remove password…'), edits: true, space: true,
      enabled: (h) => h.doc.encrypted(), run: (h) => h.doc.removePassword() },
    { id: 'doc:history', section: 'Document', icon: 'history', label: (t) => t('Version history…'), run: (h) => h.doc.history() },
    { id: 'doc:file-history', section: 'Document', icon: 'history', label: (t) => t('Versions in this file…'), run: (h) => h.doc.fileHistory() },
    { id: 'doc:copy-json', section: 'Document', icon: 'code', label: (t) => t('Copy document JSON'), run: (h) => h.doc.copyJson() },
    { id: 'doc:replace-json', section: 'Document', icon: 'code', label: (t) => t('Replace from JSON…'), edits: true, space: true, run: (h) => h.doc.replaceJson() },
    { id: 'doc:start-empty', section: 'Document', icon: 'page', label: (t) => t('Start empty'), keywords: ['start from scratch', 'new', 'blank', 'clear'], edits: true, space: true, run: (h) => h.doc.startEmpty() },
    { id: 'doc:import-md', section: 'Document', icon: 'markdown', label: (t) => t('Import…'), edits: true, space: true,
      keywords: ['markdown', 'obsidian', 'notion', 'word', 'docx', 'html'],
      run: (h) => h.doc.importMarkdown() },
  )

  out.push(
    { id: 'view:pages', section: 'View', icon: 'panelLeft', label: (t) => t('Show or hide the page list'), keys: ['['],
      keywords: ['sidebar'], run: (h) => h.togglePane() },
    { id: 'view:properties', section: 'View', icon: 'panelRight', label: (t) => t('Show or hide properties'), keys: [']'],
      keywords: ['inspector', 'panel'], enabled: (h) => !h.sealed, run: (h) => h.toggleInsp() },
    { id: 'view:reading', section: 'View', icon: 'eye', label: (t) => t('Reading view'), enabled: (h) => !h.sealed,
      run: (h) => h.toggleReading() },
    { id: 'view:present', section: 'View', icon: 'slideshow', label: (t) => t('Present'), keys: ['alt', 'mod', 'P'],
      keywords: ['slideshow', 'slides'], enabled: onPage, run: (h) => h.present() },
    { id: 'view:split', section: 'View', icon: 'split', label: (t) => t('Split this page, or close the split'), keys: ['mod', '\\'],
      keywords: ['side by side', 'pane'], enabled: onPage, run: (h) => h.toggleSplit() },
    { id: 'view:dark', section: 'View', icon: 'palette', label: (t) => t('Toggle dark mode'), keywords: ['theme', 'light', 'night'],
      run: (h) => h.toggleDark() },
    { id: 'view:graph', section: 'View', icon: 'graph', label: (t) => t('Graph'), run: (h) => h.openGraph() },
  )

  out.push(
    { id: 'go:page', section: 'Go', icon: 'page', label: (t) => t('Go to page…'), keywords: ['open', 'switch'],
      run: (h) => h.pick({ title: h.t('Go to page…'), placeholder: h.t('Find a page…'), items: pageItems(h), onPick: (id) => h.goToPage(id) }) },
    { id: 'go:beside', section: 'Go', icon: 'split', label: (t) => t('Open to the side'), keywords: ['split', 'pane', 'peek'],
      run: (h) => h.pick({ title: h.t('Open to the side'), placeholder: h.t('Find a page…'), items: pageItems(h), onPick: (id) => h.openBeside(id) }) },
    { id: 'go:upcoming', section: 'Go', icon: 'calendar', label: (t) => t('Upcoming…'), keywords: ['reminders', 'dates', 'agenda'], run: (h) => h.openUpcoming() },
    { id: 'go:search', section: 'Go', icon: 'search', label: (t) => t('Search all pages'), keys: ['mod', 'K'],
      run: (h) => h.openSearch() },
    // BACK STAYS IN THE SPACE. history.back() on the page the file opened on
    // leaves the document — measured: opened from another page, "Back" was
    // that page, and with no unload guard the unsaved edits went with it.
    // The browser's own Back button may do that; a command named in the app
    // means the app's previous page, so it is off where there is none.
    { id: 'go:back', section: 'Go', icon: 'chevronLeft', label: (t) => t('Back'), keywords: ['history'],
      enabled: (h) => h.canGoBack(), run: (h) => { if (h.canGoBack()) history.back() } },
    { id: 'go:forward', section: 'Go', icon: 'chevronRight', label: (t) => t('Forward'), keywords: ['history'],
      run: () => { history.forward() } },
    { id: 'go:prev', section: 'Go', icon: 'up', label: (t) => t('Previous page'),
      enabled: (h) => !!neighbour(h, -1), run: (h) => { const p = neighbour(h, -1); if (p) h.goToPage(p) } },
    { id: 'go:next', section: 'Go', icon: 'down', label: (t) => t('Next page'),
      enabled: (h) => !!neighbour(h, 1), run: (h) => { const p = neighbour(h, 1); if (p) h.goToPage(p) } },
    { id: 'go:trash', section: 'Go', icon: 'trash', label: (t) => t('Trash'), keywords: ['deleted', 'restore', 'bin'],
      run: (h) => h.openTrash() },
    { id: 'go:journal', section: 'Go', icon: 'book', label: (t) => t("Today's journal"), keys: ['shift', 'mod', 'J'],
      keywords: ['daily', 'today'], edits: true, space: true, run: (h) => h.openJournal() },
    { id: 'go:day-prev', section: 'Go', icon: 'chevronLeft', label: (t) => t('Previous day'), edits: true,
      enabled: (h) => !!h.store.page?.journal, run: (h) => h.stepJournal(-1) },
    { id: 'go:day-next', section: 'Go', icon: 'chevronRight', label: (t) => t('Next day'), edits: true,
      enabled: (h) => !!h.store.page?.journal, run: (h) => h.stepJournal(1) },
  )

  out.push(
    { id: 'edit:undo', section: 'Edit', icon: 'undo', label: (t) => t('Undo'), keys: ['mod', 'Z'], edits: true, space: true,
      enabled: (h) => h.store.canUndo, run: (h) => { h.store.undo(); h.repaint() } },
    { id: 'edit:redo', section: 'Edit', icon: 'redo', label: (t) => t('Redo'), keys: ['shift', 'mod', 'Z'], edits: true, space: true,
      enabled: (h) => h.store.canRedo, run: (h) => { h.store.redo(); h.repaint() } },
    { id: 'edit:find', section: 'Edit', icon: 'replace', label: (t) => t('Find and replace'), keys: ['mod', 'F'],
      run: (h) => h.openFind() },
  )

  out.push(
    { id: 'help:keys', section: 'Help', icon: 'help', label: (t) => t('Shortcuts & tips'), keys: ['?'], keywords: ['keyboard', 'hotkeys'],
      run: (h) => h.openHelp() },
    { id: 'help:about', section: 'Help', icon: 'info', label: (t) => t('About bento/spaces'), keywords: ['version', 'update'],
      run: (h) => h.openAbout() },
    { id: 'help:language', section: 'Help', icon: 'globe', label: (t) => t('Language'), keywords: ['locale', 'translate'],
      run: (h) => h.pick({
        title: h.t('Language'),
        placeholder: h.t('Language'),
        items: h.languages().map((l) => ({ id: l.code, label: l.label, icon: 'globe' as const })),
        onPick: (code) => h.chooseLanguage(code),
      }) },
  )
  return out
}

/** The page before or after this one in reading order (reading.ts' order). */
function neighbour(h: CommandHost, dir: -1 | 1): string | null {
  const s = h.store
  const order = livePages(s.doc).filter((p) => !p.archived)
  const at = order.findIndex((p) => p.id === s.pageId)
  if (at < 0) return null
  return order[at + dir]?.id ?? null
}

// ---- matching ---------------------------------------------------------------

export interface Match {
  score: number
  /** matched character positions in the text */
  hits: number[]
  /** the hits that are LOOSE: neither at a word start nor right after the
   *  hit before — the "d…u…p" strung across "Document Export PDF" */
  loose: number[]
}

const SEP = /[\s\-—·/:.,()[\]_›]/

/**
 * Fuzzy subsequence match, best alignment by dynamic programming: every query
 * character must appear in order; a character at a word start, a run of
 * consecutive characters and an early first hit all score higher, and a gap
 * costs a little per skipped character. Returns null for no match.
 *
 * The best alignment, not the first: a greedy scan matches the "h" of
 * "Heading 2" to whichever h comes first, and then cannot see that the h
 * at a word start was the one meant. Small strings, a few dozen of them, so
 * the O(query × text) table is nothing per keystroke.
 */
export function fuzzy(query: string, text: string): Match | null {
  const q = query.toLowerCase().replace(/\s+/g, '')
  const s = text.toLowerCase()
  if (!q) return { score: 0, hits: [], loose: [] }
  const n = q.length, m = s.length
  if (n > m) return null
  const NEG = -1e9
  const BONUS_START = 8, BONUS_RUN = 8, GAP = 0.3, LEAD = 0.15
  // score[i][j]: best with q[i] matched at s[j]; from[i][j]: where q[i-1] sat
  const score: Float64Array[] = []
  const from: Int32Array[] = []
  for (let i = 0; i < n; i++) {
    const row = new Float64Array(m).fill(NEG)
    const back = new Int32Array(m).fill(-1)
    const prev = i ? score[i - 1] : null
    // best predecessor with a gap, carried along j: max_k(prev[k] + GAP*k)
    let carry = NEG, carryAt = -1
    for (let j = 0; j < m; j++) {
      if (prev && j >= 2) {
        const v = prev[j - 2] + GAP * (j - 2)
        if (v > carry) { carry = v; carryAt = j - 2 }
      }
      if (s[j] !== q[i]) continue
      const start = j === 0 || SEP.test(s[j - 1])
      const own = 1 + (start ? BONUS_START : 0)
      if (!prev) { row[j] = own - LEAD * j; continue }
      // adjacent: a run
      let best = NEG, at = -1
      if (j >= 1 && prev[j - 1] > NEG / 2) { best = prev[j - 1] + BONUS_RUN; at = j - 1 }
      if (carryAt >= 0 && carry > NEG / 2) {
        const v = carry - GAP * (j - 1)
        if (v > best) { best = v; at = carryAt }
      }
      if (at < 0) continue
      row[j] = best + own
      back[j] = at
    }
    score.push(row)
    from.push(back)
  }
  const last = score[n - 1]
  let bj = -1, bs = NEG
  for (let j = 0; j < m; j++) if (last[j] > bs) { bs = last[j]; bj = j }
  if (bj < 0 || bs <= NEG / 2) return null
  const hits: number[] = []
  for (let i = n - 1, j = bj; i >= 0 && j >= 0; j = from[i][j], i--) hits.unshift(j)
  const loose = hits.filter((j, i) => !(j === 0 || SEP.test(s[j - 1]) || (i > 0 && hits[i - 1] === j - 1)))
  return { score: bs - m * 0.01, hits, loose }
}

export interface Ranked {
  cmd: Command
  /** null = it runs; else why it is off */
  off: OffWhy | null
  labelHits: number[]
  sectionHits: number[]
  score: number
}

/**
 * The palette's list for a query.
 *
 * EMPTY: what runs here, recently used first (in the order they were used),
 * then the rest in registry order. A command that is off is left out — a list
 * that opens on forty greyed rows is a list nobody reads.
 *
 * A QUERY: every match, the runnable ones first, best score first; the ones
 * that are off follow, dimmed, with the reason — "why can't I?" is answered
 * by the palette rather than by its silence. A tie keeps the recent order,
 * then registry order.
 *
 * Matched against the translated label, the translated "Section label", the
 * English of both (an English habit survives a translated interface) and the
 * keywords, where an exact keyword is worth more than any fuzzy hit: "h2" is
 * the heading, whatever the label says in Japanese.
 */
export function rank(cmds: Command[], query: string, h: CommandHost, recent: string[] = []): Ranked[] {
  const t = h.t
  const en: Say = (k) => k
  const q = query.trim()
  const rec = (c: Command) => { const i = recent.indexOf(c.id); return i < 0 ? 1e9 : i }
  const order = new Map(cmds.map((c, i) => [c, i]))
  if (!q) {
    return cmds
      .map((cmd) => ({ cmd, off: offReason(cmd, h), labelHits: [], sectionHits: [], score: 0 }))
      .filter((r) => !r.off)
      .sort((a, b) => rec(a.cmd) - rec(b.cmd) || order.get(a.cmd)! - order.get(b.cmd)!)
  }
  const out: Ranked[] = []
  const ql = q.toLowerCase().replace(/\s+/g, '')
  for (const cmd of cmds) {
    const label = cmd.label(t)
    const shown = shownSection(cmd.section)
    const sec = sectionLabel(cmd.section, t)
    const acc: { best: Ranked | null } = { best: null }
    const take = (score: number, labelHits: number[], sectionHits: number[]) => {
      if (!acc.best || score > acc.best.score) acc.best = { cmd, off: null, labelHits, sectionHits, score }
    }
    // THE SECTION IS A PREFIX, NOT A LETTER POOL. Through "Section label" a
    // loose letter in the section strung any query across the whole section:
    // measured, "dup" listed "Document Export PDF (print)" (D·u from
    // "Document", p from "PDF") and nine more Document rows under the three
    // real duplicates. The section may be matched by its word starts and runs
    // ("turn h2", "tih2"); a loose letter there drops that alignment.
    const viaSection = (m: Match | null, secLen: number): Match | null =>
      m && m.loose.every((j) => j > secLen) ? m : null
    const a = fuzzy(q, label)
    if (a) take(a.score + 0.5, a.hits, [])
    const b = shown ? viaSection(fuzzy(q, `${sec} ${label}`), sec.length) : null
    if (b) take(b.score, b.hits.filter((i) => i > sec.length).map((i) => i - sec.length - 1), b.hits.filter((i) => i < sec.length))
    const enSec = sectionLabel(cmd.section, en)
    for (const c of [fuzzy(q, cmd.label(en)), shown ? viaSection(fuzzy(q, `${enSec} ${cmd.label(en)}`), enSec.length) : null]) {
      if (c) take(c.score - 0.25, [], [])
    }
    // keywords are hidden words (a hint, a type key), so the row cannot show
    // why they matched: only an exact word, or one matched by word starts and
    // runs, counts — never letters fished out of a sentence-long hint
    for (const k of cmd.keywords ?? []) {
      if (!k) continue
      if (k.toLowerCase() === ql) { take(40 + k.length, [], []); continue }
      const c = fuzzy(q, k)
      if (c && !c.loose.length) take(c.score - 1, [], [])
    }
    if (!acc.best) continue
    acc.best.off = offReason(cmd, h)
    out.push(acc.best)
  }
  return out.sort((a, b) =>
    (a.off ? 1 : 0) - (b.off ? 1 : 0) || b.score - a.score || rec(a.cmd) - rec(b.cmd) || order.get(a.cmd)! - order.get(b.cmd)!)
}

/** How much of a pick item's text the fuzzy match reads. */
export const MATCH_MAX = 240

/** Items of a pick step, best first; an empty query keeps the given order. */
export function rankItems(items: PickItem[], query: string): Array<{ item: PickItem; hits: number[] }> {
  const q = query.trim()
  if (!q) return items.map((item) => ({ item, hits: [] }))
  const out: Array<{ item: PickItem; hits: number[]; score: number; i: number }> = []
  items.forEach((item, i) => {
    // A PAGE TITLE IS THE FILE'S, so its length is too: the match table is
    // query × text per item per keystroke, and a hand-made 100k-character
    // title would make each keystroke allocate megabytes. Nobody tells two
    // pages apart past their first couple of hundred characters.
    const label = item.label.slice(0, MATCH_MAX)
    const a = fuzzy(q, label)
    const d = item.detail ? fuzzy(q, `${item.detail.slice(0, MATCH_MAX)} ${label}`) : null
    const score = Math.max(a ? a.score + 0.5 : -Infinity, d ? d.score : -Infinity)
    if (score === -Infinity) return
    out.push({ item, hits: a ? a.hits : [], score, i })
  })
  return out.sort((x, y) => y.score - x.score || x.i - y.i)
}
