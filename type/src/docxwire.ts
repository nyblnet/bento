// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// ⋯ → Open Word document (.docx)…, and a .docx dropped anywhere on the window.
//
// The reading is docximport.ts (DOM-free, rigged in node); this file is only
// the chrome around it: pick or drop, import, replace, and say what did not
// come across.
//
// HOW IT REPLACES THE DOCUMENT — IN PLACE. ONE undoable step through
// store.replace, and the Word file brings CONTENT only:
//
//   - identity, mode and capability stay LIVE (docclass.ts TYPE_FIELDS:
//     docId, readonly/template, collab). This tab still holds the file handle
//     of the .bento.html it was opened from, so ⌘S writes back to THAT file;
//     a fresh docId, or a dropped `collab`, would overwrite the original under
//     another identity without its sharing keys (PLATFORM §3). An import is an
//     edit of this document, not a new one.
//   - history stays live too (keepLiveHistory): this file's saved versions and
//     signature salt, because a foreign file must never swap or erase them.
//
// With ONE deliberate difference: the Word file's COMMENTS come in. Comments
// are classed 'history' (docclass.ts) because for a pasted bento/type JSON they
// are this file's own log; for a redline from the other side's counsel they are
// the content — "see my note on 4.2" is why the file was sent. So the imported
// threads are ADDED to the live ones (which are kept, and will show as orphaned
// once the text they pointed at is gone): nothing this file already held is
// lost, and nothing the sender wrote is dropped.

import './docxwire.css';
import { t } from './i18n.ts';
import { registerMenuItem, registerReady, type FeatureContext } from './features.ts';
import { pickFile } from './embed.ts';
import { keepLiveHistory, TYPE_FIELDS } from './docclass.ts';
import { importDocx, DocxError } from './docximport.ts';
import { changes } from './track.ts';
import type { TypeDoc } from './model.ts';

const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const ACCEPT = `.docx,${DOCX_MIME}`;
/** a .docx larger than this is not a document anyone types */
const MAX_FILE = 200 * 1024 * 1024;

const isDocx = (f: File): boolean => /\.docx$/i.test(f.name) || f.type === DOCX_MIME;

/**
 * The importer's fixed English sentences, in the reader's language. A thunk per
 * line so every t() is a literal the catalogue audit can see, and resolves at
 * display time. A line with no entry (a future importer note) shows as written.
 */
const REPORT: Record<string, () => string> = {
  'A comment whose place in the text could not be found was kept without an anchor.': () => t('A comment whose place in the text could not be found was kept without an anchor.'),
  'A damaged part of the file could not be read and was left out.': () => t('A damaged part of the file could not be read and was left out.'),
  'A link with an unsupported or unsafe address was kept as plain text.': () => t('A link with an unsupported or unsafe address was kept as plain text.'),
  'A linked (not embedded) picture was left out.': () => t('A linked (not embedded) picture was left out.'),
  'A picture in a format other than PNG, JPEG or GIF was left out.': () => t('A picture in a format other than PNG, JPEG or GIF was left out.'),
  'A picture larger than 4 MB was left out.': () => t('A picture larger than 4 MB was left out.'),
  'A picture whose file is missing was left out.': () => t('A picture whose file is missing was left out.'),
  'Comments spanning several paragraphs were anchored to the first of them.': () => t('Comments spanning several paragraphs were anchored to the first of them.'),
  'Embedded foreign content (altChunk) was left out.': () => t('Embedded foreign content (altChunk) was left out.'),
  'Endnotes were imported as footnotes.': () => t('Endnotes were imported as footnotes.'),
  'Equations were imported as plain text.': () => t('Equations were imported as plain text.'),
  'Fonts and sizes set on individual words use the document’s default.': () => t('Fonts and sizes set on individual words use the document’s default.'),
  'Headers and footers were left out.': () => t('Headers and footers were left out.'),
  'Headings below level 3 were imported as level-3 headings.': () => t('Headings below level 3 were imported as level-3 headings.'),
  'Hidden text was left out.': () => t('Hidden text was left out.'),
  'Line breaks inside a paragraph became separate paragraphs.': () => t('Line breaks inside a paragraph became separate paragraphs.'),
  'Line breaks inside table cells became spaces.': () => t('Line breaks inside table cells became spaces.'),
  'List levels deeper than 6 were set to level 6.': () => t('List levels deeper than 6 were set to level 6.'),
  'Merged table cells were split back into a plain grid.': () => t('Merged table cells were split back into a plain grid.'),
  'Moved text is shown as a deletion and an insertion.': () => t('Moved text is shown as a deletion and an insertion.'),
  'Pictures inside table cells were left out.': () => t('Pictures inside table cells were left out.'),
  'Pictures placed inside a line of text were moved below their paragraph.': () => t('Pictures placed inside a line of text were moved below their paragraph.'),
  'Sections with different page setups were merged into one page setup.': () => t('Sections with different page setups were merged into one page setup.'),
  'Single-column tables were imported as plain paragraphs.': () => t('Single-column tables were imported as plain paragraphs.'),
  'Symbol-font characters were left out.': () => t('Symbol-font characters were left out.'),
  'Tables inside table cells were flattened into text.': () => t('Tables inside table cells were flattened into text.'),
  'Tables wider than 20 columns were cut to 20.': () => t('Tables wider than 20 columns were cut to 20.'),
  'Word fields (page numbers, dates, references) were imported as their last shown result.': () => t('Word fields (page numbers, dates, references) were imported as their last shown result.'),
};

/** Why a file could not be opened, by the importer's code. Never the file's bytes. */
function refusal(code: string): string {
  switch (code) {
    case 'depth': return t('This Word document is nested too deeply to open safely.');
    case 'size': return t('This Word document is too large to open.');
    case 'xml': return t('Part of this Word document is damaged, so it cannot be opened.');
    case 'nomain': case 'nobody': return t('This file has no Word document inside it.');
    default: return t('This is not a Word document (.docx), or it is damaged.');
  }
}

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
};

/**
 * Identity, mode and capability fields from the LIVE document — the map is
 * read, not hand-listed, so a field classed later is kept the same way. Absent
 * on the live document means absent on the result.
 */
function inPlace(live: TypeDoc, next: TypeDoc): TypeDoc {
  const l = live as Record<string, unknown>, n = next as Record<string, unknown>;
  for (const [k, cls] of Object.entries(TYPE_FIELDS)) {
    if (cls !== 'identity' && cls !== 'mode' && cls !== 'capability') continue;
    if (Object.hasOwn(l, k) && l[k] !== undefined) n[k] = structuredClone(l[k]);
    else delete n[k];
  }
  return next;
}

/** Read, import and open one .docx. Exported for the drop path and the rig. */
export async function openDocxFile(ctx: FeatureContext, file: File): Promise<boolean> {
  if (ctx.store.locked) { ctx.toast(t('This copy is view-only, so another document cannot be opened into it.')); return false; }
  if (file.size > MAX_FILE) { ctx.toast(refusal('size')); return false; }
  let imported: { doc: TypeDoc; report: string[] };
  try {
    imported = await importDocx(new Uint8Array(await file.arrayBuffer()), { name: file.name });
  } catch (e) {
    ctx.toast(refusal(e instanceof DocxError ? e.code : 'zip'));
    return false;
  }
  const live = ctx.store.doc;
  const theirs = imported.doc.comments;
  const next = inPlace(live, keepLiveHistory(live, imported.doc));
  if (theirs && Object.keys(theirs).length) next.comments = { ...(next.comments ?? {}), ...structuredClone(theirs) };
  ctx.store.replace(next);
  ctx.refresh();

  const nChanges = changes(next).length;
  const nComments = theirs ? Object.keys(theirs).length : 0;
  showReport(file.name, nChanges, nComments, imported.report);
  return true;
}

/** What came across, and what did not. A dialog only when there is something to read. */
function showReport(name: string, nChanges: number, nComments: number, report: string[]): void {
  const back = el('div', 't-overlay');
  const box = el('div', 't-dlg t-docx');
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-modal', 'true');
  box.setAttribute('aria-labelledby', 't-docx-h');
  const h = el('h3', undefined, t('Opened “{file}”').replace('{file}', name));
  h.id = 't-docx-h';
  box.append(h);

  const came: string[] = [];
  if (nChanges) came.push(nChanges === 1 ? t('1 tracked change') : t('{n} tracked changes').replace('{n}', String(nChanges)));
  if (nComments) came.push(nComments === 1 ? t('1 comment') : t('{n} comments').replace('{n}', String(nComments)));
  box.append(el('p', 't-about-blurb', came.length
    ? t('Came across with it: {what}. Review them from the Review tab.').replace('{what}', came.join(', '))
    : t('The text, headings, lists and tables came across.')));
  if (report.length) {
    box.append(el('p', 't-docx-sub', t('Not everything in a Word file has a place here:')));
    const ul = el('ul', 't-docx-list');
    for (const line of report) ul.append(el('li', undefined, (REPORT[line] ?? (() => line))()));
    box.append(ul);
  }
  box.append(el('p', 't-note', t('This replaced the document you had open. Press ⌘Z to undo.')));

  const foot = el('div', 't-dlg-foot');
  const ok = el('button', 't-btn t-primary', t('OK'));
  ok.type = 'button';
  foot.append(ok);
  box.append(foot);

  const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' || e.key === 'Enter') { e.preventDefault(); close(); } };
  function close(): void { window.removeEventListener('keydown', onKey, true); back.remove(); }
  ok.addEventListener('click', close);
  back.addEventListener('mousedown', e => { if (e.target === back) close(); });
  window.addEventListener('keydown', onKey, true);
  back.append(box);
  document.body.append(back);
  ok.focus();
}

registerMenuItem({
  id: 'docx-open',
  label: () => t('Open Word document (.docx)…'),
  // beside Compare with a file…, the other "bring a file in" row
  order: 37,
  run: ctx => { void pickFile(ACCEPT).then(f => { if (f) void openDocxFile(ctx, f); }); },
});

// A .docx dropped anywhere opens it. Only a .docx: every other drop (text,
// pictures, a Bento file onto Compare's own zone) is left exactly to whoever
// handled it before, so this cannot sit in the way of them.
registerReady(ctx => {
  // During a drag the OS may report a .docx with an EMPTY type, and its name is
  // not readable until the drop — so any FILE drag is allowed to drop (never
  // stopping propagation, so other handlers still see it), and the decision is
  // made at the drop, by name. A non-.docx drop is untouched: the browser does
  // with it exactly what it would have.
  window.addEventListener('dragover', e => {
    if (Array.from(e.dataTransfer?.types ?? []).includes('Files')) e.preventDefault();
  }, true);
  window.addEventListener('drop', e => {
    const f = Array.from(e.dataTransfer?.files ?? []).find(isDocx);
    if (!f) return;
    e.preventDefault();
    e.stopPropagation();
    void openDocxFile(ctx, f);
  }, true);
});
