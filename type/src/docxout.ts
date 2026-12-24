// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// ⋯ → Export to Word (.docx)…
//
// The menu item, the download and the report. The export itself is
// docxexport.ts (pure, node-tested); this file is only the chrome around it.
//
// THE REPORT IS THE PRODUCT'S HONESTY. Every converter drops things silently;
// this one says what Word did not get — comments, footnotes, pictures — and
// where, BEFORE the reader mails the file to a counterparty believing it is
// complete. When nothing but the always-true "Word reflows pages" note applies,
// a toast says the file is out and nothing is in the way.
//
// Everything shown is built with textContent: the report quotes nothing from
// the document today, but the title (in the filename) is the document's own
// text, and the rule in this codebase is that document text never reaches
// markup.

import './docxout.css';
import { t } from './i18n.ts';
import { registerMenuItem, type FeatureContext } from './features.ts';
import { typeDocx, needsReport, ALWAYS, type Loss } from './docxexport.ts';

/** What Word did not get, in the reader's language. Unknown codes fall back to
 *  the writer's English sentence, so a new code is never shown as nothing. */
function label(l: Loss): string {
  switch (l.code) {
    case 'comments-not-yet': return t('Comments are not in the Word file yet.');
    case 'footnote-not-yet': return t('Footnotes are not in the Word file yet.');
    case 'image-not-yet': return t('Pictures are not in the Word file yet.');
    case 'table-not-yet': return t('Tables arrive as one paragraph per cell.');
    case 'math-as-source': return t('Equations arrive as their LaTeX source.');
    case 'xref-not-yet': return t('Cross-references are left out.');
    case 'citation-not-yet': return t('Citations are left out.');
    case 'field-not-yet': return t('Fields such as page numbers are left out.');
    case 'toc-not-yet': return t('The table of contents is left out.');
    case 'embed-not-yet': return t('Embedded Bento documents are left out.');
    case 'revisions-dropped': return t('Saved versions are left out — Word has no equivalent.');
    case 'signatures-dropped': return t('Signatures are left out — a Word copy is not signed.');
    case 'font-embed-dropped': return t('Embedded fonts are not embedded in the Word file.');
    case 'font-substituted': return t('A typeface is replaced by the nearest one Word has.');
    case 'font-weight-rounded': return t('A font weight is rounded to regular or bold.');
    case 'style-color-dropped': return t('A style colour is left out.');
    case 'hyperlink-dropped': return t('Links that are not web or email addresses are kept as plain text.');
    case 'page-furniture': return t('Custom headers and footers, a watermark and line numbers are left out.');
    case 'newer-kind': return t('Content from a newer version of bento/type was written as plain paragraphs.');
    default: return l.detail;
  }
}

/** [3, 5, 6, 7] → "3, 5–7". */
export function ranges(nums: number[]): string {
  const out: string[] = [];
  for (let i = 0; i < nums.length; i++) {
    let j = i;
    while (j + 1 < nums.length && nums[j + 1] === nums[j] + 1) j++;
    out.push(j > i + 1 ? `${nums[i]}–${nums[j]}` : j === i + 1 ? `${nums[i]}, ${nums[j]}` : `${nums[i]}`);
    i = j;
  }
  return out.join(', ');
}

function where(l: Loss): string {
  if (!l.paragraphs.length) return t('Whole document');
  return l.paragraphs.length === 1
    ? t('Paragraph {list}', { list: ranges(l.paragraphs) })
    : t('Paragraphs {list}', { list: ranges(l.paragraphs) });
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  return e;
}

function download(bytes: Uint8Array, name: string): void {
  const blob = new Blob([bytes as BlobPart], {
    type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  });
  const url = URL.createObjectURL(blob);
  const a = el('a');
  a.href = url;
  a.download = name;
  a.rel = 'noopener';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

const FOCUSABLE = 'button:not([disabled]),[href],input:not([disabled]),[tabindex]:not([tabindex="-1"])';

/** The report dialog: what Word did not get, grouped, with where. */
export function showReport(name: string, losses: Loss[], fallback?: HTMLElement): HTMLElement {
  const back = el('div', 't-overlay t-docx-overlay');
  const box = el('div', 't-dlg t-docx');
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-modal', 'true');
  box.setAttribute('aria-labelledby', 't-docx-h');
  box.tabIndex = -1;

  const h = el('h3');
  h.id = 't-docx-h';
  h.textContent = t('Exported to Word');
  const file = el('p', 't-about-blurb');
  file.textContent = t('{name} is in your downloads. Word does not have everything this document uses:', { name });
  box.append(h, file);

  const groups: Array<[Loss['verdict'], string]> = [
    ['dropped', t('Not in the Word file')],
    ['approximated', t('Changed on the way')],
  ];
  for (const [verdict, title] of groups) {
    const rows = losses.filter(l => l.verdict === verdict && l.code !== ALWAYS);
    if (!rows.length) continue;
    const gh = el('div', 't-dlg-h');
    gh.textContent = title;
    const ul = el('ul', 't-docx-list');
    ul.setAttribute('aria-label', title);
    for (const l of rows) {
      const li = el('li', `t-docx-row t-docx-${verdict}`);
      li.dataset.code = l.code;
      const what = el('span', 't-docx-what');
      what.textContent = label(l);
      const at = el('span', 't-docx-where');
      at.textContent = where(l);
      li.append(what, at);
      ul.appendChild(li);
    }
    box.append(gh, ul);
  }
  const note = el('p', 't-note');
  note.textContent = t('Word lays out its own lines and pages, so page breaks can fall differently. This document is unchanged.');
  box.appendChild(note);

  const foot = el('div', 't-dlg-foot');
  const okBtn = el('button', 't-btn');
  okBtn.type = 'button';
  okBtn.textContent = t('Done');
  foot.appendChild(okBtn);
  box.appendChild(foot);

  const opener = document.activeElement as HTMLElement | null;
  const onKey = (e: KeyboardEvent): void => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; }
    if (e.key !== 'Tab') return;
    // a focus trap: Tab off either end wraps, so focus cannot leave a modal
    const f = [...box.querySelectorAll<HTMLElement>(FOCUSABLE)];
    if (!f.length) { e.preventDefault(); box.focus(); return; }
    const first = f[0], last = f[f.length - 1];
    const active = document.activeElement;
    if (e.shiftKey && (active === first || active === box)) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && active === last) { e.preventDefault(); first.focus(); }
    else if (!box.contains(active)) { e.preventDefault(); first.focus(); }
  };
  function close(): void {
    document.removeEventListener('keydown', onKey, true);
    back.remove();
    // The opener is usually a ⋯ menu row, and the menu has closed by now:
    // focusing a hidden button silently leaves the focus on <body>, where the
    // next keystroke goes nowhere. Then the document is where the person was.
    const visible = (e: HTMLElement | null): e is HTMLElement =>
      !!e && e !== document.body && e.isConnected && e.getClientRects().length > 0;
    try { (visible(opener) ? opener : fallback)?.focus({ preventScroll: true }); } catch { /* gone */ }
  }
  okBtn.addEventListener('click', close);
  back.addEventListener('mousedown', e => { if (e.target === back) close(); });
  document.addEventListener('keydown', onKey, true);

  back.appendChild(box);
  document.body.appendChild(back);
  okBtn.focus();
  return back;
}

let busy = false;

/** The menu item's action. Exported for the browser rig's sake only. */
export async function exportWord(ctx: FeatureContext): Promise<void> {
  if (busy) return;
  busy = true;
  try {
    const { bytes, name, losses } = await typeDocx(ctx.store.doc);
    download(bytes, name);
    if (needsReport(losses)) showReport(name, losses, ctx.editor.host);
    else ctx.toast(t('Exported {name}', { name }));
  } catch (err) {
    console.error('bento/type: Word export failed', err);
    ctx.toast(t('Could not export to Word.'));
  } finally {
    busy = false;
  }
}

registerMenuItem({
  id: 'export-docx',
  // a thunk, not t('…') — see features.ts's `Label`
  label: () => t('Export to Word (.docx)…'),
  // after the compare and snapshot items, before the insert-ish ones
  order: 38,
  run: ctx => { void exportWord(ctx); },
});
