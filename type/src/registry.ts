// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// THE ONE PLACE a feature module is switched on.
//
// Importing a feature file runs its registration; main.ts then renders whatever
// the registry holds. This file exists so that adding a feature is a one-line
// diff in a file nobody else is editing, instead of a diff in main.ts — which
// is what lets several features be built at once without three-way conflicts
// in the chrome.
//
// Order here is registration order, which decides ties within a toolbar group.
// Anything order-sensitive should say so with an explicit `order` instead of
// relying on this list.

import './props.ts';   // the properties panel — Text, Picture, Table, Caption
import './ctxmenu.ts';  // right-click on a table cell or picture, Shift+F10 anywhere; table rows and columns
import './image.ts';   // pictures — insert, embed, atomic pagination
import './unknownblock.ts';  // a newer build's block kind: kept, shown read-only (render.ts renderUnknown)
import './embed.ts';   // embedded Bento artifacts — a Dash chart, a Slides deck
import './watermark.ts';  // page watermarks — DRAFT, CONFIDENTIAL — on screen and in print
// accessibility — roles, keyboard menus and tabs, names, announcements (a11y.ts)
import './a11y.ts';
import './blockgrip.ts';  // the margin handle that reorders a block, and ⌥⇧↑/↓
import './reader.ts';    // Reading view: one column, no pages — phones and drafting
import './seltoolbar.ts';  // the formatting bar that appears over a selection
import './smartype.ts';   // smart quotes, dashes and the ellipsis as you type
import './find.ts';    // find and replace — panel, ⌘F, replace all
import './focus.ts';   // writing mode — focus, typewriter scrolling, word goal (view state only)
// captions, automatic figure/table numbering and cross-references
import './xref.ts';
import './layout.ts';   // paragraph properties, page setup, page breaks
import './running.ts';  // header & footer — editable running heads (runhead.ts)
import './shortcuts.ts';   // ⌘⌥0–3 body and headings, ⌘⇧7/8 lists, ⌘⇧X strikethrough
import './cite.ts';       // citations, the bibliography and the BibTeX import
import './footnote.ts';   // footnotes — insert (⌘⌥F), edit and delete; edits in notes.ts
import './math.ts';      // mathematics: inline formulas and display equations
import './linenums.ts';  // line numbers in the margin — "page 7, line 14" (linenumcore.ts)

export {};
import './link.ts';
import './mdwire.ts';   // Markdown in and out — Export, Copy, Import, and a dropped .md
import './toc.ts';        // section numbering + table of contents
import './templatewire.ts'; // Start from a template… — the gallery (templates.ts holds the documents)
import './fieldwire.ts';  // fields' page numbers + "Turn {{…}} tokens into fields" (after toc)
// the command palette (⇧⌘P) and the "/" menu — reads the registry when it
// opens, so it sees every feature whatever the import order. See palette.ts.
import './palette.ts';
// comments — margin notes on a range of text, with replies and resolution.
// Anchors ride inline.ts `shift`, so they move exactly as marks and footnote
// anchors do; nothing here can reach print (see the header of comments.ts).
import './comments.ts';
// tracked-changes review: next/previous, accept/reject at the caret, and the
// All markup/No markup/Original display modes. track.ts is the engine; this
// is what makes an eighty-change document usable.
import './review.ts';
// @mentions, assigning a comment thread to someone, and the Comments panel's
// filters (assigned to me, mentions me) — on top of comments.ts's hooks.
import './mentions.ts';
// the inline composer a new comment is written in — a margin card (a sheet on
// a phone) instead of window.prompt(); see composer.ts's header.
import './composer.ts';
import './redlineview.ts';  // snapshot redlining — own panel host, see its header
import './docxout.ts';     // ⋯ → Export to Word (.docx)…, with what Word did not get
import './compare.ts';      // the same redline against another FILE — a view, never a merge
import './docxwire.ts';     // open a Word .docx with its tracked changes and comments — see docximport.ts
// auto-save + crash recovery: a debounced IndexedDB snapshot, a restore
// banner on boot when it disagrees with the loaded file, and version
// history (About dialog). See autosave.ts's header for the full design.
import './autosave.ts';
import './history.ts';   // version history — both timelines, redline since a version, restore, name
// the static first-page render written into every saved file, for readers
// (thumbnailers) that run no script — see preview.ts's header.
import './preview.ts';
// optical margin alignment (hanging punctuation) — see micro.ts's header for
// why it can be added to a document whose pagination is already a promise.
import './micro.ts';
// style check — offline prose suggestions (fillers, redundancy, passive…),
// painted with CSS highlights; a view, never in the document. See prose.ts.
import './stylecheck.ts';
// fields and mail merge: {{tokens}} resolved at render (never in the model),
// and one complete .bento.html per row of a bound sheet. merge.ts imports
// fields.ts, so this one line mounts both — see fields.ts's header.
import './merge.ts';
// defined terms — a Review-tab section listing where a contract defines its
// capitalised vocabulary and where it uses it. A view; nothing reaches the file.
import './termspanel.ts';
// live cells: a field whose value is a cell of a sheet this document embeds,
// addressed by row label and column heading — see live.ts's header for why not
// by cell reference.
import './live.ts';
