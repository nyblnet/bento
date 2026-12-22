// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Markdown in the chrome: Export as Markdown, Copy as Markdown, Import
// Markdown, and a .md file dropped on the page. The conversion itself is
// markdown.ts (pure, node-tested); this file only moves bytes and commits.
//
// AN IMPORT NEVER REPLACES SOMEBODY'S DOCUMENT. It replaces the body only when
// the body is empty — a new document — and otherwise inserts after the
// paragraph the caret is in (after the whole table, if that is a cell). Either
// way it is ONE commit, so one ⌘Z takes all of it back, and every block gets a
// fresh id: the redline aligns on ids, and an imported paragraph is new text.
// The docId is never touched (PLATFORM §3).

import { registerMenuItem, registerReady, type FeatureContext } from './features.ts';
import { exportMarkdown, fromMarkdown, type MarkdownReport } from './markdown.ts';
import { pickFile } from './embed.ts';
import { uid, type Block, type TypeDoc } from './model.ts';
import { t } from './i18n.ts';
import { hasPageFurniture } from './furniture.ts';

const ACCEPT = '.md,.markdown,.mdown,.mkd,.txt,text/markdown,text/plain';
const IS_MD = /\.(md|markdown|mdown|mkd)$/i;
/** What a drop takes: the picker's own list, so the two never disagree. */
const IS_TAKEN = /\.(md|markdown|mdown|mkd|txt)$/i;
/** Past this a "Markdown file" is not prose somebody wrote. */
const MAX_BYTES = 16 * 1024 * 1024;

/** The sentences that say what Markdown could not carry. */
function lostNote(r: MarkdownReport, doc: TypeDoc): string {
  const parts: string[] = [];
  if (r.comments || r.embeds || r.xrefs) parts.push(t('Markdown has no comments, embeds or cross-references, so those were left out.'));
  if (hasPageFurniture(doc)) parts.push(t('Custom headers and footers, a watermark and line numbers are left out.'));
  if (r.newer) parts.push(t('Content from a newer version of bento/type was written as plain paragraphs.'));
  if (r.tracked) parts.push(t('Tracked changes were written as if accepted.'));
  return parts.length ? ' ' + parts.join(' ') : '';
}

/** A file name from the title: no path separators, no control characters. */
function fileName(doc: TypeDoc): string {
  const base = (doc.title || 'Untitled').replace(/[\u0000-\u001f\u007f/\\:*?"<>|]+/g, ' ').trim().slice(0, 120) || 'Untitled';
  return base + '.md';
}

function exportMd(ctx: FeatureContext): void {
  const { md, report } = exportMarkdown(ctx.store.doc);
  const url = URL.createObjectURL(new Blob([md], { type: 'text/markdown;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName(ctx.store.doc);
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  ctx.toast(t('Saved as Markdown') + lostNote(report, ctx.store.doc));
}

async function copyMd(ctx: FeatureContext): Promise<void> {
  const { md, report } = exportMarkdown(ctx.store.doc);
  try {
    await navigator.clipboard.writeText(md);
    ctx.toast(t('Copied as Markdown') + lostNote(report, ctx.store.doc));
  } catch {
    ctx.toast(t('The clipboard is not available here.'));
  }
}

const isEmptyBody = (body: Block[]): boolean =>
  body.every(b => (b.kind === 'para' || b.kind === 'h1' || b.kind === 'h2' || b.kind === 'h3') && b.text.trim() === '' && !b.notes?.length);

/** Bring Markdown text into the document as one undoable step. Exported for the rig. */
export function importMarkdown(ctx: FeatureContext, src: string, name = ''): number {
  if (ctx.store.locked) { ctx.toast(t('This is a view-only copy — it follows the live session but can’t change the document.')); return 0; }
  // Whole new paragraphs carry no `ins` mark Review could list or reject, so a
  // tracked document says no, as it does for table rows and footnotes.
  if (ctx.store.doc.track) { ctx.toast(t('Turn off Track changes first — adding or replacing whole paragraphs cannot be recorded as a change.')); return 0; }
  const r = fromMarkdown(src, { mint: uid });
  if (!r.body.length) { ctx.toast(t('Nothing to import — the file is empty.')); return 0; }
  const caret = ctx.editor.caret();
  ctx.store.commit(d => {
    for (const [id, text] of Object.entries(r.footnotes)) d.footnotes[id] = text;
    if (isEmptyBody(d.body)) {
      d.body = r.body;
      if (!d.title || d.title === 'Untitled') {
        const stem = name.replace(IS_MD, '').replace(/\.txt$/i, '').trim();
        const title = r.title || stem;
        if (title) d.title = title.slice(0, 500);
      }
      return;
    }
    let at = caret ? d.body.findIndex(b => b.id === caret.id) : -1;
    if (at < 0) at = d.body.length - 1;
    // never land inside a table: after its last cell
    const here = d.body[at];
    if (here?.kind === 'cell' && here.cell) {
      const table = here.cell.table;
      while (at + 1 < d.body.length && d.body[at + 1].kind === 'cell' && d.body[at + 1].cell?.table === table) at++;
    }
    d.body.splice(at + 1, 0, ...r.body);
  });
  ctx.refresh();
  ctx.toast(t('Imported {n} paragraphs from Markdown').replace('{n}', String(r.body.length)));
  return r.body.length;
}

async function readFile(ctx: FeatureContext, f: File): Promise<void> {
  if (f.size > MAX_BYTES) { ctx.toast(t('That file could not be read as Markdown.')); return; }
  let text: string;
  try { text = await f.text(); }
  catch { ctx.toast(t('That file could not be read as Markdown.')); return; }
  importMarkdown(ctx, text, f.name);
}

registerMenuItem({
  id: 'md-import',
  label: () => t('Import Markdown…'),
  order: 36,
  run: ctx => { void pickFile(ACCEPT).then(f => { if (f) void readFile(ctx, f); }); },
});
registerMenuItem({
  id: 'md-export',
  label: () => t('Export as Markdown (.md)…'),
  order: 37,
  run: exportMd,
});
registerMenuItem({
  id: 'md-copy',
  label: () => t('Copy as Markdown'),
  order: 38,
  run: ctx => { void copyMd(ctx); },
});

// A .md (or .txt) file dropped on the page imports at the drop point's paragraph. Only
// files NAMED as the picker accepts are taken; anything else — an image, a text drag —
// goes on to whoever handles it, exactly as before this existed.
registerReady(ctx => {
  const host = ctx.editor.host;
  // A file dragged over the page has to be allowed (dragover prevented) for
  // its drop to reach us at all. Text and HTML drags are not touched.
  host.addEventListener('dragover', e => {
    if (e.dataTransfer?.types?.includes('Files')) e.preventDefault();
  }, true);
  host.addEventListener('drop', e => {
    const files = [...(e.dataTransfer?.files ?? [])];
    // only a file named as text we take is ours; anything else is left to the
    // other drop handlers and the browser, untouched
    const md = files.find(f => IS_TAKEN.test(f.name));
    if (!md) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (ctx.store.locked) return;
    // put the caret where the file landed, so the import follows that paragraph
    const pos = (document as Document & { caretPositionFromPoint?(x: number, y: number): { offsetNode: Node; offset: number } | null })
      .caretPositionFromPoint?.(e.clientX, e.clientY);
    if (pos && host.contains(pos.offsetNode)) {
      const r = document.createRange();
      r.setStart(pos.offsetNode, pos.offset);
      r.collapse(true);
      const sel = getSelection();
      sel?.removeAllRanges(); sel?.addRange(r);
    }
    void readFile(ctx, md);
  }, true);
});
