// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// "Start from a template…" — the gallery, and what choosing a template does.
//
// WHAT CHOOSING DOES. A template is a NEW document, so it gets a new identity:
// templates.ts builds it with a fresh docId and no `collab`. It is opened in
// this tab the way bento/slides' "Duplicate as new deck…" and `bento.loadDoc`
// change a document — one store.replace, which the sync session notices
// (docId changed → it re-keys rather than sending the template into the old
// room) and autosave files under the new id. Four consequences, all chosen:
//
//   · The file this tab was opened from is FORGOTTEN as a save target
//     (adoptFileHandle(null)), so ⌘S asks where to put the new document rather
//     than writing a résumé over the contract it was opened from.
//   · UNDO DOES NOT CROSS IT. Opening a template is a new document, not an
//     edit, so the undo history is cleared (store.clearHistory). It used to be
//     one ⌘Z away, and that was wrong: undo restores CONTENT and keeps
//     identity and history live (store.ts header), so the contract's text came
//     back under the template's docId with no signatures, revisions or room —
//     a detached, unsigned copy that autosave filed under the wrong id.
//   · Because it cannot be undone, a document with any words in it is replaced
//     only after a confirmation. The old file on disk, and its recovery
//     snapshot under its own docId, are untouched either way.
//   · Nothing here can connect anywhere: no collab means dormant, and a new
//     document only shares when someone asks it to (PLATFORM §5).
//
// THE PREVIEWS are a miniature typeset page drawn with textContent from the
// template's blocks — NOT render.ts's renderBody, which records the document
// it last rendered and installs that document's named styles globally, so a
// preview would quietly restyle the document being edited.

import './templates.css';
import { t } from './i18n.ts';
import { registerMenuItem, type FeatureContext } from './features.ts';
import { TEMPLATES, type Template } from './templates.ts';
import { groupBlocks } from './render.ts';
import { adoptFileHandle, hasFileHandle, setEncryptionPassword } from '../../kernel/src/save.ts';
import type { Block, TypeDoc } from './model.ts';

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text) n.textContent = text;
  return n;
};

/** How many blocks a preview draws — enough to fill the miniature page. */
const PREVIEW_BLOCKS = 22;

/** A miniature first page: the template's opening blocks at their real sizes,
 *  scaled down by CSS. Text only, inert, hidden from assistive technology —
 *  the card's own label says what it is. */
function preview(d: TypeDoc): HTMLElement {
  const page = el('div', 't-tpl-page');
  page.setAttribute('aria-hidden', 'true');
  page.inert = true;
  const sheet = el('div', 't-tpl-sheet');
  page.append(sheet);
  const blocks = d.body.slice(0, PREVIEW_BLOCKS);
  let list: HTMLElement | null = null;
  let n = 0;
  for (const tok of groupBlocks(blocks)) {
    if (tok.t === 'open') { list = el(tok.kind === 'ol' ? 'ol' : 'ul', 't-tpl-list'); sheet.append(list); n = 0; continue; }
    if (tok.t === 'close') { list = null; continue; }
    if (tok.t === 'table') {
      const tbl = el('table', 't-tpl-table');
      tok.rows.forEach((row: Block[], r: number) => {
        const tr = el('tr');
        for (const c of row) tr.append(el(tok.head && r === 0 ? 'th' : 'td', '', c.text));
        tbl.append(tr);
      });
      sheet.append(tbl);
      continue;
    }
    const b = tok.block;
    if (list) { n++; list.append(el('li', '', b.text)); continue; }
    const node = el(b.kind === 'h1' ? 'h1' : b.kind === 'h2' ? 'h2' : b.kind === 'h3' ? 'h3'
      : b.kind === 'quote' ? 'blockquote' : 'p', `t-tpl-${b.kind}`, b.text);
    if (b.kind === 'toc') {
      node.textContent = b.text;
      for (const h of d.body.filter(x => x.kind === 'h2').slice(0, 5)) node.append(el('span', 't-tpl-tocline', h.text));
    }
    if (b.align && b.align !== 'justify') node.style.textAlign = b.align;
    if (b.text === '' && !b.fields?.length) node.textContent = '\u00a0';
    if (b.fields?.some(f => f.name === 'date')) node.append(new Date().toLocaleDateString());
    sheet.append(node);
  }
  void n;
  return page;
}

/** The gallery. Resolves with the chosen template, or null. */
function gallery(): Promise<Template | null> {
  return new Promise(resolve => {
    const back = el('div', 't-overlay t-tpl-overlay');
    const card = el('div', 't-dlg t-tpl-dlg');
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-modal', 'true');
    const title = el('h2', 't-tpl-title', t('Start from a template'));
    title.id = 't-tpl-title';
    card.setAttribute('aria-labelledby', title.id);
    const lede = el('p', 't-tpl-lede',
      t('Starts a new document in this window. The file you opened is not changed.'));
    const grid = el('div', 't-tpl-grid');
    grid.setAttribute('role', 'list');
    const cards: HTMLButtonElement[] = [];
    for (const tpl of TEMPLATES) {
      const item = el('div', 't-tpl-item');
      item.setAttribute('role', 'listitem');
      const b = el('button', 't-tpl-card');
      b.type = 'button';
      b.dataset.template = tpl.id;
      b.tabIndex = cards.length ? -1 : 0;
      b.append(preview(tpl.build()), el('span', 't-tpl-name', tpl.name()), el('span', 't-tpl-blurb', tpl.blurb()));
      b.setAttribute('aria-label', `${tpl.name()} — ${tpl.blurb()}`);
      b.addEventListener('click', () => done(tpl));
      item.append(b);
      grid.append(item);
      cards.push(b);
    }
    const foot = el('div', 't-dlg-foot');
    const cancel = el('button', 't-cite-btn', t('Cancel'));
    cancel.type = 'button';
    cancel.addEventListener('click', () => done(null));
    foot.append(cancel);
    card.append(title, lede, grid, foot);
    back.append(card);

    const prevFocus = document.activeElement as HTMLElement | null;
    const done = (v: Template | null) => {
      back.remove();
      document.removeEventListener('keydown', onKey, true);
      if (!v) prevFocus?.focus?.({ preventScroll: true });
      resolve(v);
    };
    // Roving focus over the grid. Columns are read from the LAYOUT (cards that
    // share the first card's top), so ↑/↓ follow whatever the width wrapped to.
    const move = (from: number, key: string): number => {
      const top0 = cards[0].getBoundingClientRect().top;
      const cols = Math.max(1, cards.filter(c => Math.abs(c.getBoundingClientRect().top - top0) < 4).length);
      const last = cards.length - 1;
      switch (key) {
        case 'ArrowRight': return Math.min(last, from + 1);
        case 'ArrowLeft': return Math.max(0, from - 1);
        case 'ArrowDown': return Math.min(last, from + cols);
        case 'ArrowUp': return Math.max(0, from - cols);
        case 'Home': return 0;
        case 'End': return last;
      }
      return from;
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(null); return; }
      const i = cards.indexOf(document.activeElement as HTMLButtonElement);
      if (i >= 0 && ['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) {
        e.preventDefault();
        const j = move(i, e.key);
        cards[i].tabIndex = -1; cards[j].tabIndex = 0; cards[j].focus();
        cards[j].scrollIntoView({ block: 'nearest' });
        return;
      }
      if (e.key === 'Tab') {
        // keep focus inside: the grid (one stop) and Cancel
        const stops = [cards.find(c => c.tabIndex === 0) ?? cards[0], cancel];
        const at = stops.indexOf(document.activeElement as HTMLButtonElement);
        e.preventDefault();
        stops[(at + (e.shiftKey ? stops.length - 1 : 1) + stops.length) % stops.length].focus();
      }
    };
    back.addEventListener('mousedown', e => { if (e.target === back) done(null); });
    document.addEventListener('keydown', onKey, true);
    document.body.append(back);
    cards[0].focus();
  });
}

/**
 * Replacing a document with words in it cannot be undone, so ask first — a
 * calm dialog in the gallery's own style, Cancel focused. Resolves true to go
 * ahead. An empty document is replaced without a question: there is nothing
 * to lose.
 */
function confirmReplace(tpl: Template): Promise<boolean> {
  return new Promise(resolve => {
    const back = el('div', 't-overlay t-tpl-overlay');
    const card = el('div', 't-dlg t-tpl-confirm');
    card.setAttribute('role', 'alertdialog');
    card.setAttribute('aria-modal', 'true');
    const title = el('h2', 't-tpl-title', t('Start a new document from “{name}”?', { name: tpl.name() }));
    title.id = 't-tpl-confirm-title';
    const body = el('p', 't-tpl-lede',
      t('This window’s document is replaced. Its file is not changed, but anything you have not saved is lost, and this cannot be undone.'));
    body.id = 't-tpl-confirm-body';
    card.setAttribute('aria-labelledby', title.id);
    card.setAttribute('aria-describedby', body.id);
    const foot = el('div', 't-dlg-foot t-tpl-confirm-foot');
    const cancel = el('button', 't-cite-btn', t('Cancel'));
    const go = el('button', 't-cite-btn t-cite-go', t('Start new document'));
    cancel.type = go.type = 'button';
    foot.append(cancel, go);
    card.append(title, body, foot);
    back.append(card);
    const done = (v: boolean) => { back.remove(); document.removeEventListener('keydown', onKey, true); resolve(v); };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(false); return; }
      if (e.key === 'Tab') { e.preventDefault(); (document.activeElement === go ? cancel : go).focus(); }
    };
    cancel.addEventListener('click', () => done(false));
    go.addEventListener('click', () => done(true));
    back.addEventListener('mousedown', e => { if (e.target === back) done(false); });
    document.addEventListener('keydown', onKey, true);
    document.body.append(back);
    cancel.focus();
  });
}

/** Does the open document hold anything a replace would lose? */
const hasWords = (d: TypeDoc): boolean =>
  d.body.some(b => b.text.trim() !== '' || b.kind === 'image' || b.kind === 'embed')
  || Object.keys(d.footnotes ?? {}).length > 0;

/** Open a template as a new document in this tab. Exported for the rig. */
export function openTemplate(ctx: FeatureContext, tpl: Template): void {
  const next = tpl.build();
  ctx.store.breakRun();
  ctx.store.replace(next);
  // a new document, not an edit: nothing to undo back into (see the header)
  ctx.store.clearHistory();
  // a different document: never let ⌘S write it over the file this tab came from
  if (hasFileHandle()) adoptFileHandle(null);
  // nor lock it with that file's password, which nobody chose for this one
  setEncryptionPassword(null);
  ctx.editor.render();
  ctx.refresh();
  const first = next.body.find(b => b.kind === 'para' || b.kind === 'h1') ?? next.body[0];
  ctx.editor.host.focus({ preventScroll: true });
  ctx.editor.setCaret({ id: first.id, at: first.text.length });
  ctx.editor.host.parentElement?.scrollTo?.({ top: 0 });
  ctx.toast(t('New document from “{name}” — ⌘S saves it as a new file', { name: tpl.name() }));
}

registerMenuItem({
  id: 'new-from-template',
  label: () => t('Start from a template…'),
  order: 2,
  run(ctx) {
    void gallery().then(async tpl => {
      if (!tpl) return;
      if (hasWords(ctx.store.doc) && !(await confirmReplace(tpl))) return;
      openTemplate(ctx, tpl);
    });
  },
});
