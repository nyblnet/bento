// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Version history — the drawer.
//
// Everything this needs already existed and is REUSED, not rebuilt:
//
//   · the autosave timeline (autosave.ts → kernel IndexedDB `versions`), which
//     About's small "Version history…" list already restores from;
//   · in-file Snapshots (`doc.revisions`, ⋯ → Snapshot, redlineview.ts);
//   · the word-level redline (redline.ts) and the Review tab's read-only
//     comparison surface (redlineview.ts showComparison — "compare is a VIEW");
//   · the restore rules (restoregate.ts, restorerules.ts): a restore is ONE
//     undoable step going 'back', so content follows the older copy while
//     identity, capability and history stay live.
//
// What this adds is the place to USE them together, the way Google Docs'
// version history is used: one list of every earlier version this document
// has — grouped by day, each with its time, its name and how many words it
// gained or lost — where picking one shows what changed since it, and from
// which it can be restored or named.
//
// The list says, on every row, where that version lives. "In the file"
// travels with every copy; "This browser" exists only here and is gone on
// another device. A list that blended them would promise a version history
// the recipient of the file does not have.
//
// What this does NOT do, deliberately:
//   · rename or delete an in-file revision. Revisions are signed history
//     (canon.ts commits to them): a rename changes what every signature
//     covers. "Name current version…" ADDS one, as ⋯ → Snapshot does.
//   · show anything while the body is sealed — listVersions returns nothing
//     then, and autosave.ts deletes the plaintext copies it finds.
//   · offer Restore or naming on a copy that cannot write (store.locked):
//     a view-only reader can browse and compare, nothing more.
//
// View state only: nothing here is written to the document except a named
// version, which is an ordinary revision. The drawer is runtime DOM outside
// the paper, so it carries data-bento-transient (PLATFORM §4).

import './history.css';
import { registerMenuItem, registerReady, type FeatureContext } from './features.ts';
import { listVersions, snapshotNow, type Snapshot } from './autosave.ts';
import { isBodySealed } from '../../kernel/src/save.ts';
import { gateRestored } from './restoregate.ts';
import { parseDoc, uid, type Block, type TypeDoc } from './model.ts';
import { humanSize } from './image.ts';
import { redline } from './redline.ts';
import { forgetReview, showComparison } from './redlineview.ts';
import { knownAuthor } from './comments.ts';
import { t } from './i18n.ts';
import {
  buildTimeline, groupByDay, parseNames, withName, cleanName, deltaText, pruneNotes,
  NAME_MAX, type VersionEntry, type VersionIn,
  versionNamesKey,
} from './versions.ts';

const NAMES_KEY = versionNamesKey;

function readNames(docId: string): Record<string, string> {
  try { return parseNames(localStorage.getItem(NAMES_KEY(docId))); } catch { return {}; }
}
function writeNames(docId: string, names: Record<string, string>): void {
  try {
    if (Object.keys(names).length) localStorage.setItem(NAMES_KEY(docId), JSON.stringify(names));
    else localStorage.removeItem(NAMES_KEY(docId));
  } catch { /* private mode: the name lasts this session only */ }
}

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
};
const btn = (cls: string, text: string, run: () => void): HTMLButtonElement => {
  const b = el('button', cls, text);
  b.type = 'button';
  b.addEventListener('click', run);
  return b;
};

const fmtTime = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const fmtDay = (ms: number) => new Date(ms).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
const fmtWhen = (ms: number) => new Date(ms).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });

/** Every earlier version of the open document, both sources, as timeline input. */
async function gather(ctx: FeatureContext): Promise<VersionIn[]> {
  const doc = ctx.store.doc;
  const out: VersionIn[] = [];
  for (const r of doc.revisions) {
    const at = Date.parse(r.at);
    out.push({ source: 'file', id: r.id, at, label: r.label, body: r.body });
  }
  // A sealed body offers nothing from this browser — the same rule About's
  // list follows (and listVersions itself returns [] while sealed).
  const device: Snapshot[] = isBodySealed() ? [] : await listVersions(doc.docId);
  const names = readNames(doc.docId);
  for (const s of device) {
    // A device snapshot is foreign input (restoregate.ts): anything parseDoc
    // refuses is not listed.
    const p = parseDoc(s.json);
    if (!p.ok) continue;
    out.push({ source: 'device', id: String(s.at), at: s.at, label: names[String(s.at)], body: p.doc.body });
  }
  return out;
}

// ───────────────────────────────────────────────────────────── the drawer

let drawer: HTMLElement | null = null;
let returnFocus: HTMLElement | null = null;
let selected: string | null = null;   // `${source}:${id}`
const keyOf = (e: VersionEntry) => `${e.source}:${e.id}`;

export function closeHistory(): void {
  if (!drawer) return;
  drawer.remove();
  drawer = null;
  selected = null;
  returnFocus?.focus?.();
  returnFocus = null;
}

export async function openHistory(ctx: FeatureContext): Promise<void> {
  if (drawer) { drawer.querySelector<HTMLElement>('.t-hist-row')?.focus(); return; }
  returnFocus = document.activeElement as HTMLElement | null;
  drawer = el('aside', 't-hist');
  drawer.setAttribute('data-bento-transient', '');
  drawer.setAttribute('role', 'dialog');
  drawer.setAttribute('aria-label', t('Version history'));
  drawer.addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeHistory(); return; }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const rows = [...drawer!.querySelectorAll<HTMLElement>('.t-hist-row')];
      const i = rows.indexOf(document.activeElement as HTMLElement);
      if (i < 0) return;
      e.preventDefault();
      rows[Math.max(0, Math.min(rows.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))].focus();
    }
  });
  document.body.append(drawer);
  await paint(ctx);
  drawer?.querySelector<HTMLElement>('.t-hist-row, .t-hist-close')?.focus();
}

async function paint(ctx: FeatureContext): Promise<void> {
  if (!drawer) return;
  const entries = buildTimeline(await gather(ctx));
  if (!drawer) return;   // closed while IndexedDB answered
  const canWrite = !ctx.store.locked;

  const head = el('div', 't-hist-head');
  head.append(el('h2', 't-hist-title', t('Version history')),
    btn('t-btn t-hist-close', '\u2715', closeHistory));
  head.lastElementChild!.setAttribute('aria-label', t('Close'));

  const body = el('div', 't-hist-body');
  if (canWrite) body.append(nameCurrentRow(ctx));

  if (!entries.length) {
    body.append(el('p', 't-hist-empty', isBodySealed()
      ? t('This document is sealed, so this browser keeps no copies of it.')
      : t('No earlier versions yet. This browser keeps one as you edit, and “Name current version” records one in the file.')));
  } else {
    const list = el('div', 't-hist-list');
    list.setAttribute('role', 'listbox');
    list.setAttribute('aria-label', t('Earlier versions'));
    for (const g of groupByDay(entries, Date.now())) {
      list.append(el('div', 't-hist-day',
        g.kind === 'today' ? t('Today') : g.kind === 'yesterday' ? t('Yesterday') : fmtDay(g.day)));
      for (const e of g.entries) list.append(row(ctx, e, canWrite));
    }
    body.append(list);
  }

  const foot = el('div', 't-hist-foot');
  foot.append(...clearRow(ctx, canWrite),
    el('p', '', t('“In the file” versions keep the text only — not footnote text. “This browser” versions are kept only here, for 30 days.')));
  drawer.replaceChildren(head, body, foot);
}

/**
 * "Clear history…", the same words and the same effect as bento/spaces' (its
 * doccmds.ts): what the file's versions hold, a confirm IN FLOW, then the
 * versions are gone from the document and the next save writes it without them.
 */
function clearRow(ctx: FeatureContext, canWrite: boolean): HTMLElement[] {
  const doc = ctx.store.doc;
  if (!doc.revisions.length) return [];
  const out = [
    el('p', '', t('History takes {size} of this file.', { size: humanSize(Math.max(1024, new TextEncoder().encode(JSON.stringify(doc.revisions)).length)) })),
    el('p', '', t('Versions include text you have deleted. They travel in this file and in invites; reading copies, view-only copies and Copy document JSON leave them out.')),
  ];
  if (!canWrite) return out;
  const box = el('div', 't-hist-clear');
  const open = btn('t-btn', t('Clear history…'), () => {
    const cancel = btn('t-btn', t('Cancel'), () => { box.replaceChildren(open); open.focus(); });
    const acts = el('div', 't-hist-clear-acts');
    acts.append(cancel, btn('t-btn t-primary', t('Clear history'), () => {
      clearInFile(ctx);
      void paint(ctx).then(() => drawer?.querySelector<HTMLElement>('.t-hist-close')?.focus());
    }));
    box.replaceChildren(
      el('p', '', t('The past text goes with them, including anything you deleted. Save the file for it to take effect.')),
      ...(Object.keys(doc.signatures ?? {}).length ? [el('p', '', t('Signatures made before this will show the history as changed.'))] : []),
      acts);
    cancel.focus();
  });
  box.append(open);
  return [...out, box];
}

/**
 * Take every version out of the document. Off the undo stack, as recording one
 * is: a document-level undo keeps history live (store.ts #apply), so ⌘Z cannot
 * bring them back. Nothing is sent to anybody: `revisions` never syncs.
 */
export function clearInFile(ctx: FeatureContext): boolean {
  if (ctx.store.locked || !ctx.store.doc.revisions.length) return false;
  const gone = new Set(ctx.store.doc.revisions.map(r => JSON.stringify(r.body)));
  ctx.store.commit(d => { d.revisions = []; }, { undoable: false });
  forgetReview(base => gone.has(JSON.stringify(base)));   // it still shows their text
  // This browser's recovery copy still has them, and is only written a moment after an
  // edit: saved and closed before that, the file would be offered them back.
  void snapshotNow(ctx);
  if (selected?.startsWith('file:')) selected = null;
  ctx.toast(t('History removed. Save to write the file without it.'));
  return true;
}

function row(ctx: FeatureContext, e: VersionEntry, canWrite: boolean): HTMLElement {
  const wrap = el('div', 't-hist-item');
  const r = el('button', 't-hist-row');
  r.type = 'button';
  r.setAttribute('role', 'option');
  const on = selected === keyOf(e);
  r.setAttribute('aria-selected', String(on));
  if (on) wrap.classList.add('on');
  r.dataset.key = keyOf(e);

  const top = el('span', 't-hist-line');
  top.append(el('span', 't-hist-time', fmtTime(e.at)));
  const where = el('span', `t-hist-where t-hist-${e.source}`,
    e.source === 'file' ? t('In the file') : t('This browser'));
  top.append(where);
  const name = el('span', 't-hist-name', e.label || (e.source === 'device' ? t('Autosaved') : t('Snapshot')));
  if (!e.label) name.classList.add('t-hist-unnamed');
  const meta = el('span', 't-hist-meta',
    e.delta === null
      ? t('{n} words', { n: e.words.toLocaleString() })
      : t('{n} words ({d})', { n: e.words.toLocaleString(), d: deltaText(e.delta) }));
  r.append(top, name, meta);
  r.addEventListener('click', () => select(ctx, e));
  wrap.append(r);

  if (on) {
    const acts = el('div', 't-hist-acts');
    if (canWrite) acts.append(btn('t-btn t-primary', t('Restore this version'), () => restore(ctx, e)));
    if (canWrite && e.source === 'device')
      acts.append(btn('t-btn', e.label ? t('Rename…') : t('Name…'), () => nameDevice(ctx, e, wrap)));
    if (acts.childElementCount) wrap.append(acts);
  }
  return wrap;
}

/** Pick a version: show what changed since it, in the Review tab's read-only redline. */
function select(ctx: FeatureContext, e: VersionEntry): void {
  selected = keyOf(e);
  const live = ctx.store.doc;
  const set = redline({ docId: live.docId, body: e.body }, { docId: live.docId, body: live.body },
                      { author: knownAuthor() || t('you') });
  const when = fmtWhen(e.at);
  const n = set.changes.length;
  showComparison(ctx, {
    base: { docId: live.docId, body: e.body },
    set,
    heading: () => n === 0 ? t('No changes since the version of {when}', { when })
      : n === 1 ? t('1 change since the version of {when}', { when })
      : t('{n} changes since the version of {when}', { n: String(n), when }),
    note: () => t('A view: pick “Restore this version” in Version history to go back to it.'),
    resolvable: false,
  });
  void paint(ctx).then(() => drawer?.querySelector<HTMLElement>(`[data-key="${CSS.escape(keyOf(e))}"]`)?.focus());
}

/**
 * Restore: ONE ⌘Z away from undone, going 'back' — content follows the older
 * copy, while identity, capability, signatures and revisions stay live
 * (restorerules.ts). A device snapshot is gated first, exactly as About's list
 * does; an in-file revision is this document's own body, so only the body moves.
 */
function restore(ctx: FeatureContext, e: VersionEntry): void {
  if (ctx.store.locked) return;
  if (e.source === 'device') {
    // re-read from storage at the click rather than trusting the listed body
    void listVersions(ctx.store.doc.docId).then(all => {
      const snap = all.find(s => String(s.at) === e.id);
      const gated = snap ? gateRestored(snap.json, ctx.store.doc) : null;
      if (!gated) { ctx.toast(t('That saved version could not be restored.')); return; }
      finish(ctx, gated, e);
    });
    return;
  }
  const next = JSON.parse(JSON.stringify(ctx.store.doc)) as TypeDoc;
  // An in-file revision records the BODY only — footnote text is not in it
  // (model.ts Revision). So the text of a note comes from the document as it
  // is now, and an anchor whose note has since been deleted is dropped HERE,
  // explicitly and reported, rather than left dangling for parseDoc to drop
  // silently on the next save.
  const pruned = pruneNotes(JSON.parse(JSON.stringify(e.body)) as Block[], next.footnotes);
  next.body = pruned.body;
  finish(ctx, next, e, pruned.dropped);
}

function finish(ctx: FeatureContext, next: TypeDoc, e: VersionEntry, droppedNotes = 0): void {
  ctx.store.restore(next, 'back');
  ctx.refresh();
  const when = fmtWhen(e.at);
  ctx.toast(droppedNotes
    ? t('Restored the version of {when}. Footnote text isn’t kept in saved versions, so {n} footnote(s) deleted since could not come back. ⌘Z undoes it.', { when, n: String(droppedNotes) })
    : t('Restored the version of {when}. ⌘Z undoes it.', { when }));
  selected = null;
  void paint(ctx);
}

/** The inline name field, used for both naming paths. */
function nameField(initial: string, placeholder: string, onDone: (v: string | null) => void): HTMLElement {
  const f = el('div', 't-hist-namefield');
  const input = el('input', 't-input');
  input.type = 'text';
  input.maxLength = NAME_MAX;
  input.value = initial;
  input.placeholder = placeholder;
  input.setAttribute('aria-label', placeholder);
  const ok = btn('t-btn t-primary', t('Save'), () => onDone(input.value));
  const cancel = btn('t-btn', t('Cancel'), () => onDone(null));
  input.addEventListener('keydown', ev => {
    if (ev.isComposing) return;
    if (ev.key === 'Enter') { ev.preventDefault(); onDone(input.value); }
    else if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); onDone(null); }
  });
  f.append(input, ok, cancel);
  queueMicrotask(() => input.focus());
  return f;
}

/** "Name current version…" — records a revision IN THE FILE, as ⋯ → Snapshot does. */
function nameCurrentRow(ctx: FeatureContext): HTMLElement {
  const box = el('div', 't-hist-current');
  const open = btn('t-btn', t('Name current version…'), () => {
    const field = nameField('', t('Version name'), v => {
      if (v === null) { box.replaceChildren(open); open.focus(); return; }
      const name = cleanName(v);
      if (!name) { box.replaceChildren(open); open.focus(); return; }
      nameCurrent(ctx, name);
      void paint(ctx);
    });
    const hint = el('p', 't-hist-hint', Object.keys(ctx.store.doc.signatures ?? {}).length
      ? t('Recorded in the file. Signatures made before it will show the history as changed.')
      : t('Recorded in the file, so every copy has it.'));
    box.replaceChildren(field, hint);
  });
  box.append(open);
  return box;
}

/**
 * Record the document as it stands, under a name — a Snapshot with a label.
 * Off the undo stack for the reason redlineview.ts takeSnapshot gives: a
 * revision is signed history, and ⌘Z must never remove one.
 */
export function nameCurrent(ctx: FeatureContext, raw: string): boolean {
  const label = cleanName(raw);
  if (!label || ctx.store.locked) return false;
  ctx.store.commit(d => {
    d.revisions.push({ id: uid('rev'), at: new Date().toISOString(), label,
                       body: JSON.parse(JSON.stringify(d.body)) });
  }, { undoable: false });
  ctx.toast(t('Named this version “{name}”', { name: label }));
  return true;
}

function nameDevice(ctx: FeatureContext, e: VersionEntry, wrap: HTMLElement): void {
  const docId = ctx.store.doc.docId;
  const field = nameField(e.label ?? '', t('Version name'), v => {
    if (v !== null) writeNames(docId, withName(readNames(docId), e.at, v));
    void paint(ctx).then(() => drawer?.querySelector<HTMLElement>(`[data-key="${CSS.escape(keyOf(e))}"]`)?.focus());
  });
  wrap.querySelector('.t-hist-acts')?.replaceWith(field);
}

// ───────────────────────────────────────────────────────────── wiring

let ctxRef: FeatureContext | null = null;

registerMenuItem({
  id: 'history',
  label: () => t('Version history…'),
  // beside Snapshot redline and Compare with a file (order 35)
  order: 34,
  run: ctx => { void openHistory(ctx); },
});

registerReady(ctx => {
  ctxRef = ctx;
  // ⌘⌥⇧H / Ctrl+Alt+Shift+H — Google Docs' key for version history. Matched by
  // PHYSICAL key: with ⌥ held, macOS reports a different character for H, so
  // the registry's character match (features.ts matchKey) would never see it.
  // Capture phase, so main.ts's own ⌘-shortcuts never see this one.
  addEventListener('keydown', e => {
    if (e.code !== 'KeyH' || !e.shiftKey || !e.altKey || !(e.metaKey || e.ctrlKey) || e.isComposing) return;
    e.preventDefault();
    e.stopPropagation();
    if (drawer) closeHistory(); else void openHistory(ctx);
  }, true);
  // A different document (Replace from JSON, a template, a .docx) means a
  // different history: close rather than show the previous one's versions.
  let docId = ctx.store.doc.docId;
  ctx.store.on(() => {
    if (ctx.store.doc.docId !== docId) { docId = ctx.store.doc.docId; closeHistory(); }
  });
});

/** For rigs and scripts. */
export const _history = { open: () => ctxRef && openHistory(ctxRef), close: closeHistory };
