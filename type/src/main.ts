// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Boot. Read the embedded document, build the store and the editor, wire the
// chrome. Kernel integration (save splice, autosave, encryption, signed
// updates, i18n) comes next — PLATFORM §10.

import './styles.css';
import { configureApp } from '../../kernel/src/app.ts';
import {
  capturePristine, readEmbeddedDoc, saveFile, currentFileName, canWriteInPlace, isBodySealed,
  parseEnvelope,
} from '../../kernel/src/save.ts';
import { passwordGate, passwordRows } from './password.ts';
import { initCollab, stampNow } from './collab.ts';
import { ICONS } from './icons.ts';
import { t } from './i18n.ts';
import { tools, menuItems, setChromeCommands, panels, matchKey, readyFns, paginatedFns, selectionFns, text as labelText, type FeatureContext } from './features.ts';
import './registry.ts';   // side-effect: every feature module registers itself
import { i18nApi } from '../../kernel/src/i18n.ts';
import { openAbout } from './about.ts';
import { groupMenuItems, menuMaxHeight, type MenuSection } from './menusections.ts';
import { startTheme } from '../../kernel/src/theme.ts';
import { openSettings, openShortcuts } from './appdialogs.ts';
import { mountHints } from './hints.ts';
import { MARK_TOOLS } from './marks.ts';
import type { BlockKind } from './model.ts';
import { parseDoc, emptyDoc, uid, wordCount, withoutEmbeddedCaps, FORMAT, type TypeDoc } from './model.ts';
import { gateRestored } from './restoregate.ts';
import { Store } from './store.ts';
import { keepLiveHistory, keepLiveSession } from './docclass.ts';
import { Editor } from './editor.ts';
import { paginate, drawPages, type Metrics } from './paginate.ts';
import { takeSnapshot, startReview } from './redlineview.ts';
import { printDocument, buildPrintDocument } from './print.ts';
import { sign as signDoc, verifyAll, sigId, latestSignature, newKey, newHistorySalt, exportPub, historyDisplay, type HistoryLine } from './canon.ts';

// Tell the kernel who this app is — must precede any kernel module use
// (window title suffix, save-picker label, update manifest).
configureApp({
  appId: 'bento-type',
  appName: 'bento/type',
  manifestUrl: 'https://bento.page/releases/type/manifest.json',
});

// The pristine capture must happen BEFORE any DOM mutation: saves re-serialize
// the captured clone, so anything the app injects afterwards (theme attributes,
// the editor's rendered blocks, measuring probes) never reaches a saved file.
capturePristine();

// Theme after the capture, for exactly that reason — `data-theme` is a viewer
// preference and must not travel in the document.
startTheme();

// ───────────────────────────────────────────────────────────── the document

const SAMPLE: Array<[string, string]> = [
  ['h1', 'Master Services Agreement'],
  ['h2', '1. Scope of Work'],
  ['para', 'The Supplier shall provide the services described in Schedule A, exercising the degree of skill and care reasonably expected of a professional supplier of comparable services. Where Schedule A conflicts with this agreement, this agreement governs.'],
  ['para', 'The Supplier may not subcontract any part of the services without the prior written consent of the Customer, such consent not to be unreasonably withheld or delayed.'],
  ['h2', '2. Fees and Payment'],
  ['para', 'Payment is due within 30 days of invoice, without set-off. Invoices shall be issued monthly in arrears and shall itemise the services performed during the period to which they relate.'],
  ['quote', 'Time for payment is of the essence.'],
  ['h2', '3. Limitation of Liability'],
  ['para', 'Subject to the foregoing, the total aggregate liability of each party under this agreement shall not exceed the total fees paid in the twelve months preceding the event giving rise to the claim.'],
];

function sampleDoc(): TypeDoc {
  const d = emptyDoc();
  d.title = 'Master Services Agreement';
  d.meta = { author: 'A. Nyblom', company: 'Example Ltd' };
  d.body = SAMPLE.map(([kind, text]) => ({ id: uid(), kind: kind as never, text }));
  // one bold run and one footnote, so both mechanisms are visible on open
  const pay = d.body.find(b => b.text.includes('30 days'))!;
  const at = pay.text.indexOf('30 days');
  pay.marks = [{ t: 'b', from: at, to: at + '30 days'.length }];
  const nid = uid('n');
  d.footnotes[nid] = 'Time runs from receipt of a valid invoice at the address in Schedule B.';
  pay.notes = [{ id: nid, at: pay.text.indexOf('without set-off.') + 'without set-off.'.length }];
  return d;
}

const embedded = readEmbeddedDoc() ?? '';
// A password-protected file (a `bento/enc` envelope in the plaintext block).
// The loader decides the app mounted by reading window.bento the moment this
// script returns, and an app waiting for a password has no document yet — so
// the `{ locked }` stub is published SYNCHRONOUSLY, before the gate (slides
// learned this in 1.2.4–1.2.8: without it every loader path read as refused
// and painted "could not start" over the gate). boot() replaces it wholesale.
const envelope = parseEnvelope(embedded);
if (envelope) {
  (window as unknown as { bento: unknown }).bento = { format: FORMAT, locked: true };
  document.title = 'bento/type';   // neutral while sealed, as the saved file's title is
  passwordGate(envelope, boot);
} else {
  boot(embedded);
}

// The whole app, from a document's JSON. A FUNCTION (not top-level code) only
// so an encrypted file can call it after its gate, which is asynchronous: the
// shell loader may run this module as a classic script or through `new
// Function`, where a top-level await is a syntax error. The body is left at
// its old indentation on purpose — it is the same code it was, and re-indenting
// twelve hundred lines would collide with every open change to this file.
function boot(embedded: string): void {
const parsed = parseDoc(embedded);
let doc: TypeDoc;
let loadNote = '';
if (parsed.ok) {
  doc = parsed.doc;
  if (parsed.repaired.length) loadNote = `repaired: ${parsed.repaired.join('; ')}`;
} else if (parsed.err === 'empty') {
  doc = sampleDoc();
} else {
  // NEVER silently start a new document over a file we could not read — the
  // spaces load contract (model.ts). Say what happened and stop.
  //
  // Built with textContent, never markup: `detail` carries text FROM THE FILE
  // (an unknown format's own name, a JSON parser's message quoting the bytes),
  // so it is shown as text whatever it contains. Guarded by
  // scripts/test-type-cantopen-browser.mjs.
  const card = document.createElement('div');
  card.style.cssText = 'max-width:44rem;margin:12vh auto;padding:0 2rem;font:15px/1.6 system-ui;color:#e6e9ef';
  const line = (tag: string, text: string, style = '') => {
    const el = document.createElement(tag);
    el.textContent = text;
    if (style) el.style.cssText = style;
    card.append(el);
  };
  line('h1', 'This file could not be opened', 'font-size:20px');
  line('p', parsed.detail);
  line('p', 'Nothing has been changed. Close this tab rather than saving over it.', 'color:#8d95a3');
  document.body.replaceChildren(card);
  // Neutral title while sealed, matching the saved file's title. A file this
  // refuses may be sealed (bento/type opens no envelope itself), so the title
  // is the app's name, whatever the shell's <title> says.
  document.title = 'bento/type';
  // Tell the shell loader this was a deliberate refusal, not a failed start
  // (its contract: { doc } running, { locked } at a password gate, { refused }
  // painted its own refusal). Without it the loader counts the throw below as
  // a path that failed, tries the next, and paints "This file could not
  // start" over this message. bento/type has no password gate, so an
  // encrypted file lands here too. Guarded by
  // scripts/test-type-cantopen-browser.mjs.
  (window as unknown as { bento: unknown }).bento = { format: FORMAT, refused: true };
  // The throw stays: it is how a module stops here, before the editor below
  // is built over this message, and a throw after a published refusal still
  // counts as started. A FIXED message: whatever reports this error may not treat it as text, and
  // the detail (which quotes the file) is already on screen above.
  throw new Error(`bento/type: the document could not be read (${parsed.err})`);
}

// ───────────────────────────────────────────────────────────────── chrome

const app = document.getElementById('app')!;
app.innerHTML = `
  <header class="t-bar">
    <div class="t-zone-doc">
      <div class="t-menuwrap">
        <button id="mark" class="t-mark" type="button" aria-haspopup="menu">
          <svg class="t-mark-svg" viewBox="0 0 32 32" width="20" height="20" aria-hidden="true">
            <rect width="32" height="32" rx="7" fill="#16273E"/>
            <rect x="5" y="5" width="7" height="22" rx="2.5" fill="#5E7699"/>
            <rect x="14" y="5" width="13" height="10" rx="2.5" fill="#FF9E8A"/>
            <rect x="14" y="17" width="13" height="10" rx="2.5" fill="#F0EBE0"/>
          </svg><b class="t-mark-word">bento<span>/</span>type</b>
        </button>
        <div class="t-menu t-menu-start" id="fileMenu" role="menu" hidden></div>
      </div>
      <input id="doctitle" class="t-doctitle" spellcheck="false">
      <div class="t-group t-history">
        <button id="undo" class="t-btn" type="button"></button>
        <button id="redo" class="t-btn" type="button"></button>
      </div>
    </div>
    <div class="t-zone-tools">
      <div class="t-group" id="gText"></div>
      <div class="t-group" id="gFormat"></div>
      <div class="t-group" id="gInsert"></div>
      <div class="t-group" id="gReview"></div>
    </div>
    <div class="t-right">
      <button id="print" class="t-btn" type="button"></button>
      <div class="t-split" id="saveSplit">
        <button id="save" class="t-btn" type="button"></button>
        <div class="t-menuwrap">
          <button id="saveMore" class="t-btn t-split-caret" type="button" aria-haspopup="menu"><span class="t-caret" aria-hidden="true">▾</span></button>
          <div class="t-menu" id="saveMenu" role="menu" hidden></div>
        </div>
      </div>
      <div class="t-group t-app">
        <button id="keys" class="t-btn" type="button"></button>
        <button id="prefs" class="t-btn" type="button"></button>
      </div>
      <div class="t-menuwrap t-more">
        <button id="more" class="t-btn" type="button"></button>
        <div class="t-menu" id="moreMenu" role="menu" hidden></div>
      </div>
    </div>
  </header>
  <div class="t-main">
    <div class="t-side">
      <div class="t-tabs">
        <button data-tab="navigate" class="on"></button>
        <button data-tab="review"></button>
        <button data-tab="sources"></button>
      </div>
      <div class="t-panel on" data-panel="navigate">
        <div class="t-seg" id="navSeg">
          <button data-view="headings" class="on"></button>
          <button data-view="pages"></button>
          <button data-view="figures"></button>
          <button data-view="results"></button>
        </div>
        <div class="t-view on" data-view="headings"><div class="t-outline" id="outline"></div></div>
        <div class="t-view" data-view="pages"><div class="t-outline" id="pages"></div></div>
        <div class="t-view" data-view="figures"><div id="figuresHost"></div></div>
        <div class="t-view" data-view="results"><div id="findHost"></div></div>
      </div>
      <div class="t-panel" data-panel="review">
        <div class="t-sub" data-sub="comments"></div>
        <div id="commentsHost"></div>
        <div class="t-sub" data-sub="changes"></div>
        <div id="reviewPanel"></div>
        <div class="t-sub" data-sub="redline"></div>
        <div id="redlinePanel"></div>
        <div class="t-sub" data-sub="sigs"></div>
        <div id="sigsPanel"></div>
      </div>
      <div class="t-panel" data-panel="sources"><div id="citeHost"></div></div>
    </div>
    <div class="t-centre">
      <div class="t-scroll"><div class="t-wrap">
        <div class="t-paper" id="paper"></div><div class="t-deco" id="deco"></div>
      </div></div>
      <div class="t-corner"><span class="t-status" id="status"></span></div>
      <button id="sidebar" class="t-edge t-edge-l" type="button"></button>
      <button id="props" class="t-edge t-edge-r" type="button"></button>
    </div>
    <aside class="t-props" id="propsPanel"></aside>
  </div>`;

const paper = document.getElementById('paper')!;
const deco = document.getElementById('deco')!;
const statEl = document.getElementById('status')!;

const store = new Store(doc);
const editor = new Editor(paper, store);

// ───────────────────────────────────────────────────── chrome: labels & icons
//
// Set from script rather than written into the markup so every user-visible
// string passes through one place — which is what makes the i18n sweep a sweep
// rather than an archaeology dig through a template literal.
const byId = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

const label = (id: string, html: string, tip: string, text = '') => {
  const b = byId(id);
  b.innerHTML = html + (text ? `<span class="t-lbl">${text}</span>` : '');
  b.title = tip;
};

// LABEL RULE — every bar control gets a `title`, full stop (an icon with no
// tooltip names nothing). A VISIBLE text label is rarer, and earned only one
// of two ways: (1) the control's face reports STATE, not just an action — Save/
// Saved and the theme cycle both change what they say depending on what
// happens next, and an icon alone can't say that; or (2) the icon stands for a
// whole HIDDEN CATEGORY rather than one verb — Insert's "+" could mean a
// picture, a table, a citation… nothing short of a word says which. Every
// other control (sidebar, props, link, comment, find, undo, redo, ⋯) is one
// icon-legible verb with a universally-read glyph, so it stays icon-only and
// leans on its tooltip. Breaking this into "some buttons happen to have text"
// is how the bar drifted into its current mix with no rule at all.
// The panels' show/hide lives ON their edges as chevron tabs, docked to the
// screen edge when a panel is closed — slides' drawer pulls. The bar keeps its
// width for the tools.
label('sidebar', ICONS.chevron, t('Outline — show or hide the document map'));
label('props', ICONS.chevron, t('Format — show or hide the properties panel'));
label('undo', ICONS.undo, t('Undo (⌘Z)'));
label('redo', ICONS.redo, t('Redo (⇧⌘Z)'));
label('save', ICONS.save, t('Save (⌘S)'), t('Save'));
label('print', ICONS.print, t('Print or save as PDF (⌘P)'));
// The app's own buttons, one cluster at the corner, as slides has them: how to
// drive it and how it is set up for you — never the document's.
label('keys', ICONS.keyboard, t('Keyboard shortcuts (⌘/)'));
label('prefs', ICONS.settings, t('Settings — language, appearance, your name (⌘,)'));
// These three fold into ⋯ on a narrow bar, where a menu row has no hover to
// reveal a title: each carries a name that only a menu shows (.t-mlbl).
for (const id of ['print', 'keys', 'prefs']) {
  const m = document.createElement('span');
  m.className = 't-mlbl';
  m.textContent = byId(id).title.replace(/\s*\([^)]*\)\s*$/, '').replace(/\s+—.*$/, '');
  byId(id).appendChild(m);
}
// ⋯ exists only once the bar is too narrow for its tools (fitBar's fold tier).
label('more', ICONS.more, t('More actions'));
byId('saveMore').title = t('Save options — a copy for yourself');
byId('saveMore').setAttribute('aria-label', t('Save options — a copy for yourself'));
byId('mark').title = t('File — new, print, review, signing, history, about');
const showAbout = () => openAbout({
  store,
  pages: metrics.pages.length,
  onReplaceDoc: json => {
    // as opening a .docx or Markdown does: a copy that follows somebody else's
    // document must not hold text of its own, nor hand it to their open tab
    if (store.locked) { alert(t('This copy is view-only, so another document cannot be opened into it.')); return; }
    try {
      const parsed = parseDoc(json);
      if (!parsed.ok) {
        // `empty` carries no detail — the tagged union says so, and reading
        // `.detail` off it would have printed "undefined" to the one person
        // who most needs to know what went wrong.
        alert(parsed.err === 'empty'
          ? t('That JSON was empty.')
          : t('That is not a bento/type document: {detail}', { detail: parsed.detail }));
        return;
      }
      // The paste brings content, never history: this file's revisions and
      // comments stay as they are (docclass.ts keepLiveHistory).
      keepLiveSession(store.doc, parsed.doc);
      store.replace(keepLiveHistory(store.doc, parsed.doc));
      // store.replace swaps the model; only this rebuilds the paper from it.
      // Without it the document changed and the screen did not — which is what
      // "Replace from JSON…" did on the day it was added.
      editor.render();
      schedule();
    } catch { alert(t('That JSON could not be read.')); }
  },
  // A version THIS BROWSER kept — gated, never trusted for identity. See
  // restoregate.ts for why this is not onReplaceDoc.
  onRestoreDoc: json => {
    const doc = gateRestored(json, store.doc);
    if (!doc) { alert(t('That saved version could not be restored.')); return; }
    // Going BACK to an older version: its content returns, but history stays
    // live, so restoring never discards revisions made since (restorerules.ts).
    store.restore(doc, 'back');
    editor.render();
    schedule();
  },
});

for (const [sub, text] of [['comments', t('Comments')], ['changes', t('Tracked changes')],
                           ['redline', t('Snapshot redline')], ['sigs', t('Signatures')]] as const) {
  const n = document.querySelector<HTMLElement>(`.t-sub[data-sub="${sub}"]`);
  if (n) n.textContent = text;
}
// An empty section under a heading explains nothing, and this one is empty
// until someone has taken a snapshot — which is exactly the step a person does
// not know about yet. So the empty state IS the instruction.
//
// The live tracked-changes list is review.ts's `trackedChanges` panel, mounted
// into `reviewPanel`; the on-demand snapshot comparison is redlineview.ts's
// `redline` panel, mounted into its OWN `redlinePanel` — two different hosts
// on purpose, so accepting a redline change can never erase the tracked-
// changes list sitting above it (or vice versa). Both through the feature
// registry — nothing to build here.
for (const [tab, text] of [['navigate', t('Navigate')], ['review', t('Review')], ['sources', t('Sources')]] as const) {
  const b = document.querySelector<HTMLElement>(`.t-tabs [data-tab="${tab}"]`);
  if (b) b.textContent = text;
}

// The DOCUMENT TITLE, in the bar — the one thing every other app in the suite
// puts there and this one only had buried in the page. It is what the window
// title, the save-picker filename and `{{title}}` all read.
const titleInput = byId<HTMLInputElement>('doctitle');
titleInput.value = store.doc.title;
titleInput.setAttribute('aria-label', t('Document title'));
titleInput.addEventListener('input', () => {
  store.commit(d => { d.title = titleInput.value || 'Untitled'; }, { run: '__title' });
});
store.on(() => {
  if (document.activeElement !== titleInput && titleInput.value !== store.doc.title) {
    titleInput.value = store.doc.title;
  }
});

// The bar's measured fit (fitBar) is wired up much further down, right after
// every group and the ⋯ menu are actually mounted onto it — see the note
// there for why the ordering matters.

// ─────────────────────────────────────────────── the feature registry, rendered
//
// Everything a feature module registered at import time becomes chrome here.
// A feature is one file plus one line in registry.ts; nothing below knows what
// any particular feature is.
const featureCtx: FeatureContext = {
  store, editor,
  refresh: () => { editor.render(); schedule(); },
  toast: (m: string) => toast(m),
  showPanel: (id: string) => {
    document.querySelector('.t-main')!.classList.remove('t-side-off');
    showTab(id);
  },
};

const toolButton = (spec: ReturnType<typeof tools>[number]) => {
  const b = document.createElement('button');
  b.className = 't-btn';
  b.type = 'button';
  b.id = `tool-${spec.id}`;
  const titleText = labelText(spec.title);
  // Icon-only buttons rely on `title` in the BAR, but a row folded into the ⋯
  // menu (see fitBar/setBarFolded below) has no hover to reveal that — a menu
  // row has to name itself. `.t-mlbl` costs nothing while the button lives in
  // the bar: styles.css only shows it inside `.t-menu`. The parenthetical
  // shortcut ("(⌘K)") is dropped — a shortcut hint is dead weight on a row you
  // reach precisely because a shortcut wasn't an option.
  b.innerHTML = spec.icon + (spec.label
    ? `<span class="t-lbl">${labelText(spec.label)}</span>`
    : `<span class="t-mlbl">${titleText.replace(/\s*\([^)]*\)\s*$/, '')}</span>`);
  b.title = titleText;
  // mousedown, not click: the caret must survive pressing a toolbar button
  b.addEventListener('mousedown', e => { e.preventDefault(); spec.run(featureCtx); });
  return b;
};

const mountTools = (hostId: string, group: 'format' | 'insert' | 'review' | 'right') => {
  const host = byId(hostId);
  for (const spec of tools(group)) host.appendChild(toolButton(spec));
  if (!host.children.length) host.remove();
};

/**
 * INSERT IS ONE BUTTON, not eight.
 *
 * Every feature that can put something in the document registered its own icon,
 * and the bar reached thirty-nine buttons needing 1253px inside a 1120px
 * window — accumulated a feature at a time, never designed. slides solved the
 * same problem the same way (shapeDropdown, mediaDropdown): related inserts
 * live behind one control, so adding the ninth thing costs no width at all.
 *
 * They are also the RARE actions. A picture or a citation is chosen
 * deliberately, once; bold is pressed mid-sentence without looking. Frequency
 * is what earns a place in the bar.
 */
const mountInsertMenu = () => {
  const host = byId('gInsert');
  const specs = tools('insert');
  if (!specs.length) { host.remove(); return; }
  const wrap = document.createElement('div');
  wrap.className = 't-menuwrap';
  const btn = document.createElement('button');
  btn.className = 't-btn';
  btn.type = 'button';
  btn.id = 'insertMenuBtn';
  btn.innerHTML = ICONS.plus + `<span class="t-lbl">${t('Insert')}</span>`;
  btn.title = t('Insert a picture, table, formula, citation…');
  const menu = document.createElement('div');
  menu.className = 't-menu';
  menu.hidden = true;
  for (const spec of specs) {
    const item = document.createElement('button');
    item.type = 'button';
    item.innerHTML = spec.icon + `<span>${labelText(spec.label ?? spec.title)}</span>`;
    item.addEventListener('mousedown', e => { e.preventDefault(); menu.hidden = true; spec.run(featureCtx); });
    menu.appendChild(item);
  }
  btn.addEventListener('click', e => { e.stopPropagation(); const open = menu.hidden; closeMenus(); menu.hidden = !open; });
  document.addEventListener('click', () => { menu.hidden = true; });
  wrap.append(btn, menu);
  host.appendChild(wrap);
};

/**
 * THE TEXT GROUP — the style of the paragraph and the three character formats,
 * in the bar. They are what a word processor is reached for mid-sentence, and
 * a style that lived only in a panel closed by default was a style nobody
 * found. The same lists the Format panel and the selection toolbar use
 * (props.ts kinds, marks.ts MARK_TOOLS), so the three can never disagree.
 */
const STYLE_KINDS: Array<[BlockKind, () => string]> = [
  ['para', () => t('Body')], ['h1', () => t('Title')], ['h2', () => t('Heading')],
  ['h3', () => t('Subheading')], ['quote', () => t('Quote')],
  ['ul', () => t('Bulleted list')], ['ol', () => t('Numbered list')],
];
const styleSel = document.createElement('select');
styleSel.id = 'styleSel';
styleSel.className = 't-style';
styleSel.title = t('Paragraph style');
styleSel.setAttribute('aria-label', t('Paragraph style'));
for (const [kind, name] of STYLE_KINDS) {
  const o = document.createElement('option');
  o.value = kind;
  o.textContent = name();
  styleSel.appendChild(o);
}
// The caret the picker acts on. Choosing from a <select> moves focus off the
// paper, so the block has to be remembered from before the press.
let lastCaret: ReturnType<Editor['caret']> = null;
document.addEventListener('selectionchange', () => {
  const c = editor.caret();
  if (c && paper.contains(document.activeElement)) lastCaret = c;
});
/** Back to the words, with whatever was selected there still selected. */
const backToText = () => {
  const sel = getSelection();
  const here = sel?.rangeCount && paper.contains(sel.getRangeAt(0).startContainer) ? sel.getRangeAt(0).cloneRange() : null;
  paper.focus({ preventScroll: true });
  if (here) { sel!.removeAllRanges(); sel!.addRange(here); } else editor.setCaret(lastCaret);
};
// With the keyboard, one arrow key on a closed list already IS a choice. It is
// applied, and the focus stays, so the next arrow tries the next style; Enter
// or Esc goes back to the text. A mouse has chosen once and goes straight back.
let styleByKey = false;
styleSel.addEventListener('pointerdown', () => { styleByKey = false; });
styleSel.addEventListener('keydown', e => {
  if (e.key === 'Enter' || e.key === 'Escape') { e.preventDefault(); backToText(); return; }
  styleByKey = true;
});
styleSel.addEventListener('change', () => {
  const kind = styleSel.value as BlockKind;
  backToText();
  editor.setKind(kind);
  if (styleByKey) styleSel.focus({ preventScroll: true });
});
const markBtns = MARK_TOOLS.filter(m => m.t === 'b' || m.t === 'i' || m.t === 'u').map(m => {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 't-btn';
  b.id = `mark-${m.t}`;
  b.innerHTML = m.icon + `<span class="t-mlbl">${m.title().replace(/\s*\([^)]*\)\s*$/, '')}</span>`;
  b.title = m.title();
  b.setAttribute('aria-pressed', 'false');
  // mousedown, not click: the selection must survive pressing it
  b.addEventListener('mousedown', e => { e.preventDefault(); editor.toggle(m.t); });
  return [m.t, b] as const;
});
byId('gText').append(styleSel, ...markBtns.map(([, b]) => b));
/** The bar's text group follows the caret: its style, and which marks are on. */
const paintTextGroup = () => {
  const c = editor.caret();
  const blk = c ? store.block(c.id) : undefined;
  const known = blk && STYLE_KINDS.some(([k]) => k === blk.kind);
  styleSel.disabled = !known;
  if (known) styleSel.value = blk!.kind;
  const on = editor.activeMarks() as Set<string>;
  for (const [mt, b] of markBtns) {
    b.classList.toggle('on', on.has(mt));
    b.setAttribute('aria-pressed', String(on.has(mt)));
  }
};

mountTools('gFormat', 'format');
mountInsertMenu();
mountTools('gReview', 'review');

// ───────────────────────────────────────── the File menu, on the wordmark
//
// The suite's arrangement (slides, DECISIONS 2026-10-30): the wordmark opens
// what acts on the DOCUMENT — new, export, review, history, about. Save ▾ holds
// only the ways to save; the corner cluster is the app. It is REBUILT on every
// open, because a row's label can be a function of state ("Hide comments"
// becomes "Show comments") and a menu rendered once at mount describes the
// action you already took.
type Row = [icon: string, label: string, tip: string, run: () => void];
// Each captioned section is a role="group" named after its caption, so a screen
// reader announces "Export, group" as focus enters it; rows stay buttons with
// role="menuitem" one level down. An uncaptioned section is rows directly.
const fillMenu = (menu: HTMLElement, sections: Array<[string, Row[]]>) => {
  menu.replaceChildren();
  for (const [cap, rows] of sections) {
    if (!rows.length) continue;
    let host: HTMLElement = menu;
    if (cap) {
      const group = document.createElement('div');
      group.className = 't-menu-group';
      group.setAttribute('role', 'group');
      const c = document.createElement('div');
      c.className = 't-menu-cap';
      // a caption names the section; it is not an item to land on
      c.setAttribute('role', 'presentation');
      c.textContent = cap;
      // aria-label, not aria-labelledby: the caption is drawn in capitals
      // (text-transform), and Chromium hands the TRANSFORMED text to a screen
      // reader as the name — "EXPORT", which some read letter by letter
      group.setAttribute('aria-label', cap);
      group.appendChild(c);
      menu.appendChild(group);
      host = group;
    }
    for (const [icon, text, tip, run] of rows) {
      const b = document.createElement('button');
      b.type = 'button';
      b.setAttribute('role', 'menuitem');
      // a row without an icon keeps the column, so every label starts on one edge
      b.innerHTML = (icon || '<span class="t-ico"></span>') + `<span>${esc(text)}</span>`;
      if (tip) b.title = tip;
      b.addEventListener('click', () => {
        // chosen from the keyboard, the row had the focus; hidden with it, the
        // focus would fall to the page and the next key would go nowhere
        const had = menu.contains(document.activeElement);
        closeMenus();
        if (had) backToText();
        run();
      });
      host.appendChild(b);
    }
  }
};
// The registered rows are grouped by SECTION (menusections.ts), not by a bare
// `order`: features chosen in separate branches reused the same numbers, and a
// merged menu interleaved unrelated rows in one 31-row list. Each section has
// a caption; rows sort by order then label within it. Static rows come first in
// their section; About is always last.
const fileSections = (): Array<[string, Row[]]> => {
  const reg = groupMenuItems(menuItems(), spec => labelText(spec.label));
  const rows = (s: MenuSection): Row[] =>
    reg.get(s)!.map(spec => [spec.icon ?? '', labelText(spec.label), '', () => spec.run(featureCtx)] as Row);
  return [
    [t('New'), [
      [ICONS.template, t('Start from scratch…'),
        t('Empty this document down to one blank paragraph. Keeps its title, styles and live session — ⌘Z undoes.'),
        startFromScratch],
      ...rows('new'),
    ]],
    [t('Open and import'), rows('open')],
    [t('Export'), [
      [ICONS.print, t('Print or PDF…'), t('Your browser’s print dialog saves a PDF — with the same page breaks you see here.'), () => doPrint()],
      ...rows('export'),
    ]],
    [t('Review'), [
      [ICONS.history, t('Snapshot'), t('Keep this version, to compare against later'), () => takeSnapshot(featureCtx)],
      [ICONS.review, t('Review changes…'), t('Show what changed since the last snapshot, and accept or reject each change'), () => startReview(featureCtx)],
      [ICONS.sign, t('Sign…'), t('Sign this exact text with this device’s key'), () => void signNow()],
      ...rows('review'),
    ]],
    [t('Page'), rows('page')],
    [t('View'), rows('view')],
    [t('Tools'), rows('tools')],
    [t('Document'), [
      [ICONS.info, t('About bento/type'), t('Version, updates, this file, version history, the document as JSON'), () => showAbout()],
    ]],
  ];
};
const saveSections = (): Array<[string, Row[]]> => [
  ['', [
    [ICONS.copy, t('Save a copy…'), t('A backup of this document for yourself — same document, same live session (⇧⌘S)'), () => void save(true)],
  ]],
  ['', passwordRows({
    docId: () => store.doc.docId,
    save: () => save(),
    // also DIRTY: until a save lands, the file on disk is not what this promises
    repaint: () => markDirty(),
    toast: (m) => toast(m),
  })],
];

const MENUS: Array<[trigger: string, menu: string, fill: () => void]> = [
  ['mark', 'fileMenu', () => fillMenu(byId('fileMenu'), fileSections())],
  ['saveMore', 'saveMenu', () => fillMenu(byId('saveMenu'), saveSections())],
];
function closeMenus() {
  for (const [trig, id] of MENUS) {
    byId(id).hidden = true;
    byId(trig).setAttribute('aria-expanded', 'false');
  }
  byId('moreMenu').hidden = true;
  const insert = document.getElementById('insertMenuBtn')?.nextElementSibling;
  if (insert instanceof HTMLElement) insert.hidden = true;
}
for (const [trig, id, fill] of MENUS) {
  byId(trig).setAttribute('aria-expanded', 'false');
  // a mouse on a menu leaves the caret, and the selection, in the text
  for (const el of [byId(trig), byId(id)]) el.addEventListener('mousedown', e => e.preventDefault());
  byId(trig).addEventListener('click', e => {
    e.stopPropagation();
    const menu = byId(id);
    const opening = menu.hidden;
    closeMenus();
    if (!opening) return;
    fill();
    menu.hidden = false;
    byId(trig).setAttribute('aria-expanded', 'true');
  });
}
document.addEventListener('click', closeMenus);

// EVERY menu in the bar fits the space under it, and scrolls inside it.
//
// A fixed `max-height: calc(100vh - 80px)` guessed the bar's height and ignored
// the phone's browser chrome and home indicator, so the File menu, once twenty
// features had joined it, ran past the bottom of the screen with its last rows
// (About among them) unreachable. The space is MEASURED instead, against the
// visual viewport, each time a menu opens — and again on resize while one is
// open. One observer covers the File, Save, Insert and ⋯ menus alike, whoever
// builds them.
// The home indicator / browser chrome inset, read through a CSS variable so it
// can be overridden (a test cannot set env() in Chromium). styles.css defines
// --t-safe-bottom as env(safe-area-inset-bottom, 0px).
const safeProbe = document.createElement('div');
safeProbe.setAttribute('data-bento-transient', '');
safeProbe.style.cssText = 'position:fixed;visibility:hidden;pointer-events:none;height:0;padding-bottom:var(--t-safe-bottom,0px)';
document.body.appendChild(safeProbe);
const fitMenu = (menu: HTMLElement) => {
  if (menu.hidden) return;
  const vv = window.visualViewport;
  menu.style.maxHeight = `${menuMaxHeight({
    viewTop: vv?.offsetTop ?? 0,
    viewHeight: vv?.height ?? window.innerHeight,
    menuTop: menu.getBoundingClientRect().top,
    safeBottom: parseFloat(getComputedStyle(safeProbe).paddingBottom) || 0,
  })}px`;
};
const barMenus = () => [...document.querySelectorAll<HTMLElement>('.t-bar .t-menu')];
new MutationObserver(recs => {
  for (const r of recs) if (r.target instanceof HTMLElement && r.target.classList.contains('t-menu')) fitMenu(r.target);
}).observe(document.querySelector('.t-bar')!, { subtree: true, attributes: true, attributeFilter: ['hidden'] });
const refitMenus = () => { for (const m of barMenus()) fitMenu(m); };
addEventListener('resize', refitMenus);
window.visualViewport?.addEventListener('resize', refitMenus);
window.visualViewport?.addEventListener('scroll', refitMenus);
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeMenus(); });

/**
 * Size the bar by MEASURING it, not by width breakpoints.
 *
 * The same reasoning as slides' fitTopbar, and the same tiers: start at the
 * widest layout and step down while the bar overflows its own box. Breakpoints
 * were wrong here for the reason they are wrong there — zoom, OS text scaling
 * and longer translations all change how much room the same buttons need at
 * one viewport width.
 *
 * The title is the only shrinkable item, so flexbox crushes it toward its floor
 * before anything technically overflows: stepping down only on hard overflow
 * would leave full labels beside an unusably narrow title. So squeeze counts
 * as overflow too.
 *
 * THIS BLOCK MUST COME AFTER the groups and the ⋯ menu are mounted (above),
 * not before. Measured: with fitBar wired up where the "obvious" spot was —
 * right after the title input, before mountTools('gFormat', …) etc. ran — its
 * FIRST call and its ResizeObservers all saw a bar missing every format/
 * insert/review button. Nothing observed afterward ever re-triggered it (the
 * bar's own box size doesn't change just because overflowing children were
 * appended inside it), so a page loaded directly at a narrow width — no
 * interactive resize in between — stayed permanently untiered with real
 * buttons hanging off the end of the bar (measured: 118px past the edge at
 * 620px wide, forever, since nothing ever asked again).
 */
const bar = document.querySelector<HTMLElement>('.t-bar')!;
const TIERS = ['t-bar-compact', 't-bar-tight', 't-bar-fold'];
const ALL_BAR_CLASSES = [...TIERS, 't-bar-micro'];

// Groups whose buttons are plain, POPOVER-FREE actions — safe to reparent
// wholesale into the ⋯ menu when the fold tier engages. gInsert stays put: it
// is ITSELF a dropdown, and nesting one popover inside another gets silently
// clipped the moment the outer one scrolls (hard-won #10, CLAUDE.md — an
// `overflow-y` menu clips any floating child, so a folded control must render
// as a plain menu ROW, never a second floater). Reparenting the SAME button
// nodes (not clones) keeps every listener intact for free.
const FOLD_GROUPS = ['gFormat', 'gReview'];
// …and the corner's single buttons, which are plain actions too. Insert stays
// in the bar (a dropdown); the style picker and B/I/U drop out at this tier
// (styles.css) — the selection toolbar and the Format panel both carry them.
const FOLD_SINGLES = ['print', 'keys', 'prefs'];
const foldHome = new WeakMap<HTMLElement, HTMLElement>();
const foldNext = new WeakMap<HTMLElement, Node | null>();
const foldSep = document.createElement('div');
foldSep.className = 't-menu-sep';
foldSep.hidden = true;
byId('moreMenu').appendChild(foldSep);
let barFolded = false;
function setBarFolded(next: boolean) {
  if (next === barFolded) return;
  barFolded = next;
  const menu = byId('moreMenu');
  if (next) {
    for (const gid of FOLD_GROUPS) {
      const host = document.getElementById(gid);
      if (!host) continue;
      for (const btn of [...host.children] as HTMLElement[]) {
        foldHome.set(btn, host);
        menu.insertBefore(btn, foldSep);
      }
    }
    for (const id of FOLD_SINGLES) {
      const btn = document.getElementById(id);
      if (!btn?.parentElement) continue;
      foldHome.set(btn, btn.parentElement);
      foldNext.set(btn, btn.nextSibling);
      menu.insertBefore(btn, foldSep);
    }
    // nothing follows the folded tools, so no rule after them
    foldSep.hidden = true;
  } else {
    // Walk the menu in DOM order so buttons land back in the same relative
    // order they left it, and only touch the ones THIS moved (foldHome is
    // empty for the menu's own static rows).
    for (const btn of [...menu.children] as HTMLElement[]) {
      const home = foldHome.get(btn);
      if (!home) continue;
      // a single goes back BEFORE the sibling it left (its group has others)
      const next = foldNext.get(btn);
      if (next && next.parentNode === home) home.insertBefore(btn, next); else home.appendChild(btn);
      foldHome.delete(btn); foldNext.delete(btn);
    }
    foldSep.hidden = true;
  }
}

function fitBar() {
  if (!bar.isConnected) return;
  bar.classList.remove(...ALL_BAR_CLASSES);
  setBarFolded(false);
  const title = bar.querySelector<HTMLElement>('.t-doctitle');
  const tooTight = () =>
    bar.scrollWidth - bar.clientWidth > 1 || (title ? title.clientWidth < 96 : false);
  for (const tier of TIERS) {
    if (!tooTight()) return;
    bar.classList.add(tier);
    if (tier === 't-bar-fold') setBarFolded(true);
  }
  // Folding the groups away is the last thing that can free width. If the bar
  // is STILL too tight — or the title still can't clear its floor — the title
  // has nowhere left to shrink to, so it drops out cleanly instead of being
  // crushed below one legible character (measured: 24px wide at ~560px before
  // this tier existed, narrower than a single glyph).
  if (tooTight()) bar.classList.add('t-bar-micro');
}
// BOTH signals, deliberately. ResizeObserver catches content-driven changes
// (a longer title, a translated label) that no resize event reports; the
// resize event catches viewport changes when RO callbacks are being throttled,
// which happens whenever the page is not painting — a background tab, or a
// hidden preview pane. Measured: with only the observer, the bar stayed
// untiered and overflowed at 700px because the callback never ran.
fitBar();
new ResizeObserver(() => fitBar()).observe(bar);
new ResizeObserver(() => fitBar()).observe(document.documentElement);
window.addEventListener('resize', fitBar);

// And a MutationObserver, which is the third signal slides has always had
// (CLAUDE.md: "driven by a Resize- + MutationObserver on the bar") and this
// app was missing.
//
// It matters because the bar's own BOX does not change when its CONTENTS do.
// The document title is painted after this first fitBar() runs, and a longer
// title makes the bar too tight without resizing it — so no ResizeObserver
// fires and the bar stays one tier short. Measured: loaded directly at 480px
// the bar overflowed by 23px with a button hanging past its edge, and a single
// stray resize event was enough to fix it, which is the signature of a missing
// re-measure rather than a broken measurement.
//
// It DISCONNECTS around its own call: fitBar adds classes and reparents
// buttons into the ⋯ menu, which are themselves mutations, and an observer
// that watched its own work would never stop.
const barWatch = new MutationObserver(() => {
  barWatch.disconnect();
  fitBar();
  barWatch.observe(bar, { childList: true, characterData: true, subtree: true });
});
barWatch.observe(bar, { childList: true, characterData: true, subtree: true });

// LEFT — navigation and review: facts about the document as a whole.
//
// A panel that names a `host` becomes a SECTION of one of the three tabs
// declared above; only a panel without one still gets a tab of its own. That
// is what took the sidebar from eight tabs to three.
for (const spec of panels('left')) {
  let panel: HTMLElement;
  const host = spec.host ? document.getElementById(spec.host) : null;
  if (host) {
    panel = host;
  } else {
    const tab = document.createElement('button');
    tab.dataset.tab = spec.id;
    tab.textContent = labelText(spec.label);
    document.querySelector('.t-tabs')!.appendChild(tab);
    panel = document.createElement('div');
    panel.className = 't-panel';
    panel.dataset.panel = spec.id;
    document.querySelector('.t-side')!.appendChild(panel);
  }
  spec.mount(panel, featureCtx);
  // `update` was declared on PanelSpec and never called, so a panel that
  // implemented it was silently dead. Wired to the same signal everything else
  // repaints on.
  if (spec.update) store.on(() => spec.update!(panel, featureCtx));
}

// RIGHT — the properties of whatever is selected. Stacked rather than tabbed:
// a property panel answers "what is this thing", and hiding half the answer
// behind a tab is how a formatting panel becomes a place people stop looking.
for (const spec of panels('right')) {
  const panel = document.createElement('div');
  panel.className = 't-panel';
  panel.dataset.panel = spec.id;
  // a DIV, not an <h3>: these are chrome, and a real heading here joins the
  // document's own headings for anything that collects them
  byId('propsPanel').appendChild(panel);
  // NO header added here. A contextual panel owns its whole body and rebuilds
  // it with replaceChildren, which wiped a header the loop had just added — so
  // the label vanished the first time the panel refreshed. A panel that wants a
  // title writes its own section, which is also what lets ONE panel show
  // several (Text, Picture, Table) as the selection changes.
  spec.mount(panel, featureCtx);
  if (spec.update) store.on(() => spec.update!(panel, featureCtx));
}
if (!byId('propsPanel').children.length) {
  const empty = document.createElement('p');
  empty.className = 't-props-empty';
  empty.textContent = t('Select something to see its properties.');
  byId('propsPanel').appendChild(empty);
}

// feature shortcuts, ahead of the editor's own so a feature can claim one
window.addEventListener('keydown', e => {
  const hit = matchKey(e);
  if (hit) { e.preventDefault(); hit.run(featureCtx); }
}, true);

// active-state highlighting, on the same signal the mark buttons use
const paintToolStates = () => {
  for (const group of ['format', 'insert', 'review'] as const) {
    for (const spec of tools(group)) {
      if (!spec.active) continue;
      document.getElementById(`tool-${spec.id}`)?.classList.toggle('on', spec.active(featureCtx));
    }
  }
};

// the ⋯ menu — present only at the fold tier, holding what the bar gave up
const moreMenu = byId('moreMenu');
byId('more').addEventListener('click', e => {
  e.stopPropagation();
  const opening = moreMenu.hidden;
  closeMenus();
  moreMenu.hidden = !opening;
});
moreMenu.addEventListener('click', () => { moreMenu.hidden = true; });


let metrics: Metrics = { pages: [], ms: 0 };

/**
 * Re-measure and redraw. Deliberately NOT on every keystroke: pagination reads
 * layout, so calling it per character would force a synchronous reflow on each
 * one. It runs on an idle beat instead, which is what makes typing feel free.
 */
let idle: number | undefined;
// The document's typeface, onto the paper. Set before pagination measures
// anything: a different face changes every line box, so measuring first would
// paginate the old type.
const applyDocType = () => {
  const ty = store.doc.type;
  paper.style.setProperty('--doc-family', ty?.family ?? '');
  paper.style.setProperty('--doc-size', ty?.size ? `${ty.size}px` : '');
};

const repaginate = () => {
  applyDocType();
  metrics = paginate(store.doc, paper);
  drawPages(store.doc, paper, deco, metrics);
  // page numbers are knowable only here, so anything that shows one is told now
  for (const f of paginatedFns()) f(featureCtx, metrics, paper);
  buildOutline();
  buildPages();
  paint();
  void paintSigs();
};
const schedule = () => {
  clearTimeout(idle);
  idle = setTimeout(repaginate, 180) as unknown as number;
};

// A picture that finishes decoding changes the flow's height, so the pages have
// to be recomputed — see renderImage. Listening on the paper rather than per
// image keeps this to one handler however many pictures a document has.
paper.addEventListener('t-relayout', () => schedule());

const paint = () => {
  const d = store.doc;
  const n = metrics.pages.length || 1;
  const words = wordCount(d);
  const notes = Object.keys(d.footnotes).length;
  statEl.textContent = [
    n === 1 ? t('1 page') : t('{n} pages', { n }),
    words === 1 ? t('1 word') : t('{n} words', { n: words.toLocaleString() }),
    ...(notes ? [notes === 1 ? t('1 note') : t('{n} notes', { n: notes })] : []),
  ].join(' · ');
  // the layout time is for the curious, not the status line
  statEl.title = t('Laid out in {ms} ms', { ms: metrics.ms.toFixed(0) }) + (loadNote ? ` · ${loadNote}` : '');
};

const refresh = () => { markDirty(); paint(); schedule(); };
editor.onChange = refresh;
store.on(refresh);

// Bold, italic and underline moved to the properties panel with the rest of the
// character formatting; strikethrough and code live in the ⋯ menu. Only the
// ones still in the chrome are wired here, and the lookup is GUARDED rather
// than asserted: `getElementById(id)!` on a button that had moved was a
// TypeError at boot that tsc could not see — the app rendered its paper and
// then stopped before it published `window.bento`, so it looked like it worked.
// Strikethrough and code USED to live here as two loose buttons, exiled into ⋯
// when the toolbar ran out of room. They have a proper home now — the
// selection toolbar, which appears over the words they act on — so they are
// gone from the overflow menu rather than being offered in two places at once.
editor.onSelection = (active) => {
  void active;
  paintToolStates();
  paintTextGroup();
  for (const f of selectionFns()) f(featureCtx);
};
// A list button TOGGLES: pressing Bulleted list on an item that is already
// bulleted returns it to a paragraph. Without that the button is a one-way door
// and the only way back is the style menu, which is not where anyone looks.

byId('sidebar').addEventListener('click', () => {
  document.querySelector('.t-main')!.classList.toggle('t-side-off');
});
byId('props').addEventListener('click', () => {
  document.querySelector('.t-main')!.classList.toggle('t-props-off');
});
// `[` and `]` collapse the panels, as they do in slides and dash
window.addEventListener('keydown', e => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const tag = (e.target as HTMLElement)?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || (e.target as HTMLElement)?.isContentEditable) return;
  if (e.key === '[') document.querySelector('.t-main')!.classList.toggle('t-side-off');
  if (e.key === ']') document.querySelector('.t-main')!.classList.toggle('t-props-off');
});
document.getElementById('undo')!.addEventListener('mousedown', (e) => {
  e.preventDefault(); store.undo(); editor.render(); refresh();
});
document.getElementById('redo')!.addEventListener('mousedown', (e) => {
  e.preventDefault(); store.redo(); editor.render(); refresh();
});

// ────────────────────────────────────────────────────────── sidebar

const esc = (t: string) => t.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]!));
const el = (tag: string, cls?: string) => {
  const n = document.createElement(tag); if (cls) n.className = cls; return n;
};
function showTab(name: string) {
  document.querySelectorAll<HTMLElement>('.t-tabs button')
    .forEach(b => b.classList.toggle('on', b.dataset.tab === name));
  document.querySelectorAll<HTMLElement>('.t-panel')
    .forEach(p => p.classList.toggle('on', p.dataset.panel === name));
}
document.querySelectorAll<HTMLElement>('.t-tabs button')
  .forEach(b => b.addEventListener('click', () => showTab(b.dataset.tab!)));

/**
 * The Navigate tab's four views — Headings, Pages, Figures, Results.
 *
 * A SEGMENTED CONTROL rather than four more tabs, because these are four
 * answers to one question ("where is it?") and tabs would say they are four
 * different tools. Word's navigation pane has worked this way since 2010.
 */
function showView(name: string) {
  document.querySelectorAll<HTMLElement>('#navSeg button')
    .forEach(b => b.classList.toggle('on', b.dataset.view === name));
  document.querySelectorAll<HTMLElement>('.t-view')
    .forEach(p => p.classList.toggle('on', p.dataset.view === name));
}
for (const [view, text] of [['headings', t('Headings')], ['pages', t('Pages')],
                            ['figures', t('Figures')], ['results', t('Results')]] as const) {
  const b = document.querySelector<HTMLElement>(`#navSeg [data-view="${view}"]`);
  if (b) { b.textContent = text; b.addEventListener('click', () => showView(view)); }
}

/** Pages, each with the first heading that lands on it. */
function buildPages() {
  const box = document.getElementById('pages');
  if (!box) return;
  box.replaceChildren();
  const paperTop = paper.getBoundingClientRect().top + store.doc.page.marginTop;
  // Where each heading sits, measured once rather than per page.
  const heads = store.doc.body
    .filter(b => b.kind === 'h1' || b.kind === 'h2' || b.kind === 'h3')
    .map(b => {
      const node = paper.querySelector<HTMLElement>(`[data-id="${CSS.escape(b.id)}"]`);
      return { text: b.text, y: node ? node.getBoundingClientRect().top - paperTop : 0 };
    });
  for (const pg of metrics.pages) {
    const first = heads.find(h => h.y >= pg.start - 1 && (!isFinite(pg.end) || h.y < pg.end));
    const a = el('a', 'pagerow') as HTMLAnchorElement;
    a.innerHTML = `<span class="pg">${pg.n}</span>${esc(first ? first.text : t('(no heading)'))}`;
    a.addEventListener('click', () => {
      // scroll to the page's own top, not to a heading it may not contain
      paper.scrollIntoView({ behavior: 'smooth', block: 'start' });
      const wrap = paper.closest('.t-scroll');
      if (wrap) wrap.scrollTop = Math.max(0, pg.start);
    });
    box.appendChild(a);
  }
}

/** The outline, with the page each heading lands on. */
function buildOutline() {
  const box = document.getElementById('outline')!;
  const heads = store.doc.body.filter(b => b.kind === 'h2' || b.kind === 'h3');
  box.replaceChildren();
  if (!heads.length) {
    const h = el('div', 't-hint'); h.textContent = t('Headings appear here.');
    box.appendChild(h); return;
  }
  const paperTop = paper.getBoundingClientRect().top + store.doc.page.marginTop;
  for (const b of heads) {
    const node = paper.querySelector<HTMLElement>(`[data-id="${CSS.escape(b.id)}"]`);
    const y = node ? node.getBoundingClientRect().top - paperTop : 0;
    const pg = metrics.pages.find(p => y >= p.start - 1 && (!isFinite(p.end) || y < p.end));
    const a = el('a', b.kind) as HTMLAnchorElement;
    a.innerHTML = `<span class="pg">${pg ? pg.n : ''}</span>${esc(b.text)}`;
    a.addEventListener('click', () =>
      paper.querySelector(`[data-id="${CSS.escape(b.id)}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
    box.appendChild(a);
  }
}

// ───────────────────────────────────────────── revisions and redlining
//
// The actual snapshot-taking, diffing and card-painting live in
// redlineview.ts, registered through the feature registry with its own panel
// host (`redlinePanel`) — see that file's header for why this used to be a
// `buildReview` here that painted into review.ts's `reviewPanel` and erased
// review.ts's live tracked-changes list every time a redline change was
// resolved. This wiring is just the two static ⋯-menu buttons calling in.

// ─────────────────────────────────────────────────────────── signatures

const KEYSTORE = 'bento-type-key';
let deviceKey: CryptoKeyPair | null = null;
async function getKey(): Promise<CryptoKeyPair> {
  if (deviceKey) return deviceKey;
  let saved: string | null = null;
  try { saved = localStorage.getItem(KEYSTORE); } catch { /* storage blocked */ }
  const EC = { name: 'ECDSA', namedCurve: 'P-256' } as const;
  if (saved) {
    const j = JSON.parse(saved);
    deviceKey = {
      privateKey: await crypto.subtle.importKey('jwk', j.priv, EC, true, ['sign']),
      publicKey: await crypto.subtle.importKey('jwk', j.pub, EC, true, ['verify']),
    };
    return deviceKey;
  }
  const k = await newKey();
  try {
    localStorage.setItem(KEYSTORE, JSON.stringify({
      priv: await crypto.subtle.exportKey('jwk', k.privateKey),
      pub: await crypto.subtle.exportKey('jwk', k.publicKey),
    }));
  } catch { /* an unsaved key still signs this session */ }
  deviceKey = k;
  return k;
}
/** This device's public key, or null if it has never signed. NEVER mints a
 *  key: painting the Signatures panel must not create a signing key as a side
 *  effect. (getKey only mints when nothing is saved, and this returns first.) */
async function devicePub(): Promise<string | null> {
  if (deviceKey) return exportPub(deviceKey);
  let saved: string | null = null;
  try { saved = localStorage.getItem(KEYSTORE); } catch { /* storage blocked */ }
  if (!saved) return null;
  return exportPub(await getKey());
}
const fingerprint = (pub: string) =>
  pub.replace(/[^a-zA-Z0-9]/g, '').slice(0, 24).match(/.{1,4}/g)!.join(' ').toUpperCase();

async function signNow() {
  let who = '';
  try { who = localStorage.getItem('bento-type-name') ?? ''; } catch { /* ignore */ }
  const name = window.prompt('Your name, shown beside the signature', who);
  if (!name) return;
  try { localStorage.setItem('bento-type-name', name); } catch { /* ignore */ }
  const key = await getKey();
  // The history commitment is salted by the document's own historySalt. The
  // first signature mints it, in the document, and it is never replaced: every
  // later signature commits to history under the same salt (canon.ts).
  if (!store.doc.historySalt) {
    const salt = newHistorySalt();
    store.commit(d => { d.historySalt = salt; }, { undoable: false });
  }
  // follows the latest signature in display order — ORDERING only (ruling 7)
  const prev = latestSignature(store.doc.signatures);
  const entry = await signDoc(store.doc, key, { name, prev });
  const id = sigId(store.doc.docId, entry);
  entry.at = new Date().toISOString();
  // NOT undoable (ruling 7): a signature leaves only by its signer's or the
  // owner's removal, never by ⌘Z — and a 'back' restore keeps signatures live
  // (restorerules.ts), so an undo step here would only be a step that does nothing.
  // its OWN key, so a concurrent signer's lands beside it rather than over it
  store.commit(d => { d.signatures[id] = entry; }, { undoable: false });
  markDirty(); showTab('sigs'); await paintSigs();
  toast('Signed');
}

/** Each history line as a LITERAL t() call, so the i18n sweep finds them. */
function historyLabel(line: HistoryLine): string {
  switch (line) {
    case 'matches': return t('History matches what was signed');
    case 'not-included': return t('This copy doesn’t include the history');
    case 'elsewhere': return t('History kept on the signer’s copy');
    case 'changed': return t('The history has changed since you signed — a Snapshot or a trim does this');
    case 'missing': return t('The history you signed is missing from this document');
  }
}

async function paintSigs() {
  const box = document.getElementById('sigsPanel')!;
  const sigs = store.doc.signatures;
  box.replaceChildren();
  if (!Object.keys(sigs).length) {
    const h = el('div', 't-hint');
    h.innerHTML = `Nothing signed yet.<br><br>A signature covers the document's <b>content</b> —
      not its timestamp, not which theme you are using — so re-saving never breaks one, but
      changing a word, or even a bold run, always does.<br><br>Each signature also commits to the
      one before it, which proves the <b>order</b> people signed in without trusting anyone's clock.`;
    box.appendChild(h);
    return;
  }
  const res = await verifyAll(store.doc, sigs);
  const mine = await devicePub();
  res.entries.forEach(r => {
    const s = r.sig;
    const card = el('div', 't-card');
    // ATTESTATION — checked for every signature: is it valid, and is the
    // content what was signed?
    // Each signature stands on its own (ruling 7): which one it follows is
    // ordering, shown below, and never makes it invalid.
    const state = r.ok ? `<span class="t-ok">${esc(t('✓ valid'))}</span>`
      : (r.why === 'content-changed'
        ? `<span class="t-bad">${esc(t('✕ the content has changed since this was signed'))}</span>`
        : `<span class="t-bad">${esc(t('✕ invalid signature'))}</span>`);
    // HISTORY — shown as a state only where this replica can know it (ruling
    // (8), canon.ts historyDisplay); someone else's reads neutral.
    const h = historyDisplay(r.history, mine !== null && s.pub === mine);
    const label = historyLabel(h.line);
    const hist = h.tone === 'neutral'
      ? `<div class="t-note">${esc(label)}</div>`
      : `<div class="t-note"><span class="${h.tone === 'ok' ? 't-ok' : 't-warn'}">${esc(label)}</span></div>`;
    card.innerHTML =
      `<div class="what" style="font-weight:600">${esc(s.name || 'unnamed')}</div>` +
      `<div class="t-fp">${fingerprint(s.pub)}</div>` +
      `<div class="who" style="margin:5px 0 0">${state}` +
      `${r.after ? ` · ${esc(t('after {name}', { name: sigs[r.after].name || 'previous' }))}` : ''}</div>` +
      hist;
    box.appendChild(card);
  });
  // two names on one key is exactly what a signature cannot prove
  const byKey = new Map<string, Set<string>>();
  for (const s of Object.values(sigs)) {
    if (!byKey.has(s.pub)) byKey.set(s.pub, new Set());
    byKey.get(s.pub)!.add(s.name || 'unnamed');
  }
  const shared = [...byKey.values()].find(n => n.size > 1);
  if (shared) {
    const w = el('div', 't-hint');
    w.style.cssText = 'margin-top:10px;border-inline-start:2px solid var(--warnc);padding-inline-start:9px';
    w.innerHTML = `<span class="t-warn">Two names, one key.</span> ${[...shared].map(esc).join(' and ')}
      signed with the <b>same</b> key — on this device that is simply you signing twice. Between real
      parties it would mean one of the names is a claim the signature does not support.`;
    box.appendChild(w);
  }
  const foot = el('div', 't-hint');
  foot.style.marginTop = '10px';
  foot.innerHTML = res.ok
    ? `The chain is intact. Verify a signer by reading their fingerprint aloud — nothing here proves
       <i>who</i> holds a key, only that the same key signed these exact words, in this order.`
    : `<span class="t-bad">This chain no longer verifies.</span> Either the text changed after
       signing, or a signature was altered or removed.`;
  box.appendChild(foot);
}

// ─────────────────────────────────────────────────────────── a small toast
let toastEl: HTMLElement | null = null, toastT: number | undefined;
function toast(msg: string) {
  if (!toastEl) {
    toastEl = el('div');
    toastEl.style.cssText = 'position:fixed;left:50%;bottom:26px;transform:translateX(-50%);' +
      'background:var(--ink);color:var(--chrome);padding:9px 15px;border-radius:8px;font-size:12.5px;' +
      'box-shadow:0 10px 34px rgb(0 0 0 / .35);opacity:0;transition:opacity .18s;pointer-events:none;z-index:99';
    document.body.appendChild(toastEl);
  }
  toastEl.textContent = msg;
  toastEl.style.opacity = '1';
  clearTimeout(toastT);
  toastT = setTimeout(() => { toastEl!.style.opacity = '0'; }, 2200) as unknown as number;
}

// ─────────────────────────────────────────────────────────────── saving
//
// The whole platform promise in one button: this file rewrites ITSELF. The
// kernel owns the splice, the File System Access path and the download
// fallback, so the app only has to say when and with what.
let dirty = false;
const markDirty = () => { dirty = true; touched = true; paintTitle(); };
/** Has the document changed since this PAGE opened, saved or not? A save can
 *  be a download or a "Save as", so "nothing unsaved" does not mean the file a
 *  reload would open has it. */
let touched = false;

function paintTitle() {
  const name = currentFileName();
  const docTitle = store.doc.title || t('Untitled');
  // Neutral title while sealed, matching the saved file's title.
  document.title = isBodySealed() ? 'bento/type' : `${dirty ? '• ' : ''}${docTitle} — bento/type`;
  const btn = document.getElementById('save')!;
  // Update the LABEL only. Setting textContent here wiped the icon that
  // label() had just installed, so the button silently lost its glyph the
  // first time the dirty flag moved — which is every document, immediately.
  const lbl = btn.querySelector('.t-lbl');
  if (lbl) lbl.textContent = dirty ? t('Save') : t('Saved');
  // Save is ink-filled always (the suite's ruling D1); the amber dot on its
  // corner is what says there is something to save.
  btn.classList.toggle('t-dirty', dirty);
  // These two were the ONLY strings the pseudo-locale audit caught, and the
  // reason is worth keeping: this function had a local `const t` holding the
  // document title, which shadowed the imported t(). The sweep could not have
  // wrapped them without renaming it first.
  btn.title = name
    ? (dirty
        ? t('Save to {file}', { file: name })
        : t('Saved to {file}', { file: name })) +
      (canWriteInPlace() ? '' : t(' (downloads a copy)'))
    : t('Save (⌘S)');
}

async function save(forcePicker = false) {
  // Embeds leave this file without their sharing keys even if one reached the
  // live document by a path parseDoc never saw (a peer's sync op). The
  // document's OWN collab is kept — it is this file's.
  stampNow();
  const result = await saveFile(withoutEmbeddedCaps(store.doc), forcePicker);
  if (result === 'cancelled') return;
  // Clear the dot only for a save of THIS file. 'copied' ("Save a copy…") wrote a
  // DIFFERENT file, so the open document is still unsaved — keep dirty set (and
  // paintTitle then shows the unsaved state, not a false "Saved to …").
  if (result === 'saved' || result === 'saved-as' || result === 'downloaded') dirty = false;
  paintTitle();
}

document.getElementById('save')!.addEventListener('click', () => void save());
addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
    e.preventDefault();
    void save(e.shiftKey);          // ⇧⌘S = save as
  }
});
// Leaving with unsaved work should cost a prompt. A document that edits itself
// has no server-side copy to fall back on.
addEventListener('beforeunload', (e) => { if (dirty) { e.preventDefault(); e.returnValue = ''; } });

// ─────────────────────────────────────────────────────────────── printing
//
// Print uses the SAME page breaks the editor computed, so the printed
// pagination is the one the outline and the page numbers already showed. It
// repaginates first rather than trusting a stale measurement — the alternative
// is a document that prints differently from the one on screen, which is the
// exact failure the deterministic-pagination promise exists to prevent.
function doPrint() {
  repaginate();
  printDocument(store.doc, metrics, { pageNumbers: true, bareFirstPage: false });
}
document.getElementById('print')!.addEventListener('click', doPrint);
addEventListener('keydown', (e) => {
  // plain ⌘P only: ⌘⌥P is "previous change" (review.ts), ⇧⌘P the palette
  if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'p') { e.preventDefault(); doPrint(); }
});

/**
 * Start from scratch — one blank paragraph, in THIS file. Keeps the document's
 * identity, title, styles, page setup and live session, so it is the same
 * document emptied, not a new one; one ⌘Z brings everything back. No dialog:
 * an undoable action does not need a question in front of it.
 */
function startFromScratch() {
  if (store.locked) { toast(t('This is a view-only copy — it follows the live session but can’t change the document.')); return; }
  // every paragraph would go with nothing for Review to show or reject
  if (store.doc.track) { toast(t('Turn off Track changes first — adding or replacing whole paragraphs cannot be recorded as a change.')); return; }
  const id = uid();
  store.breakRun();
  // the notes go with the text that cited them; one ⌘Z brings both back
  store.commit(d => { d.body = [{ id, kind: 'para', text: '' }]; d.footnotes = {}; });
  editor.render();
  paper.focus({ preventScroll: true });
  editor.setCaret({ id, at: 0 });
  schedule();
  toast(t('A blank page — ⌘Z brings the text back'));
}

// ─────────────────────────────────────────── the corner: shortcuts, settings
const showSettings = () => { if (!document.querySelector('.t-settings')) openSettings({ onTheme: () => repaginate(), isDirty: () => touched }); };
// The chrome's own actions, for the command palette: rows that belong to no
// feature module, so the registry does not have them.
setChromeCommands(() => [
  { id: 'scratch', label: t('Start from scratch…'), run: startFromScratch },
  { id: 'copy', label: t('Save a copy…'), keys: '⇧⌘S', run: () => void save(true) },
  ...(saveSections().at(-1)![1].map(([icon, label, , run], i) => ({ id: `password-${i}`, icon, label, run }))),
  { id: 'snap', label: t('Snapshot'), run: () => takeSnapshot(featureCtx) },
  { id: 'review', label: t('Review changes…'), run: () => startReview(featureCtx) },
  { id: 'sign', label: t('Sign…'), run: () => void signNow() },
  { id: 'settings', label: t('Settings'), keys: '⌘,', run: showSettings },
  { id: 'shortcuts', label: t('Keyboard shortcuts'), keys: '⌘/', run: openShortcuts },
  { id: 'about', label: t('About bento/type'), run: () => showAbout() },
]);
byId('keys').addEventListener('click', () => openShortcuts());
byId('prefs').addEventListener('click', showSettings);
addEventListener('keydown', (e) => {
  const mod = e.metaKey || e.ctrlKey;
  if (mod && !e.altKey && (e.key === '/' || e.key === '?')) { e.preventDefault(); openShortcuts(); return; }
  if (mod && !e.altKey && !e.shiftKey && e.key === ',') { e.preventDefault(); showSettings(); return; }
  // a bare ? opens the sheet too, as in slides — but never while typing
  if (e.key === '?' && !mod) {
    const tgt = e.target as HTMLElement | null;
    if (tgt && (tgt.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(tgt.tagName))) return;
    e.preventDefault(); openShortcuts();
  }
});

// One tooltip for the whole chrome — the suite's (hints.ts): dark, after a
// short rest, with the shortcut set apart as key caps.
mountHints(document.body, new AbortController().signal);

repaginate();
dirty = false; touched = false; paintTitle();

// scripting surface, per PLATFORM §7
(window as unknown as Record<string, unknown>).bento = {
  format: store.doc.format,
  get doc() { return store.doc; },
  store, editor,
  save: (picker = false) => save(picker),
  print: () => doPrint(),
  printHtml: () => { repaginate(); return buildPrintDocument(store.doc, metrics, { pageNumbers: true }); },
  paginate: () => { repaginate(); return metrics; },
  get pages() { return metrics.pages; },
  // PLATFORM §7: the AI round-trip surface. `loadDoc` is the scripted twin of
  // About's "Replace from JSON…", and `serialize` is what a tool reads back.
  serialize: () => { stampNow(); return JSON.stringify(store.doc); },
  loadDoc: (json: string) => {
    if (store.locked) return false;      // the same rule as Replace from JSON
    const parsed = parseDoc(json);
    if (!parsed.ok) {
      // The MESSAGE is a fixed sentence: whoever catches this may render it,
      // and `detail` can quote the file (an unknown format's own name, a JSON
      // parser's message about the bytes). The detail rides on its own
      // property for a scripting caller that wants it, as data.
      const err = new Error(`bento/type: the document could not be read (${parsed.err})`);
      if (parsed.err !== 'empty') Object.assign(err, { detail: parsed.detail });
      throw err;
    }
    keepLiveSession(store.doc, parsed.doc);
    store.replace(keepLiveHistory(store.doc, parsed.doc));      // the same rule as Replace from JSON
    editor.render();
    schedule();
    return true;
  },
  // The language engine, so `bento.i18n.setLocale('x-pseudo')` can audit for
  // unswept strings — which is the only way to find one that is cheap enough
  // to actually do.
  i18n: i18nApi,
};

// ─────────────────────────────────────────────────────────────────── ready
//
// LAST LINE ON PURPOSE. Called from beside the panels() loop, where it visually
// belongs, featureCtx.refresh() reaches `schedule` inside its temporal dead
// zone — "Cannot access 'schedule' before initialization" — and the editor
// boots blank. The agent that needed this hook found that by applying the patch
// and loading the app, not by reading, and said so in its note; this comment is
// here so the next person does not move it back.
// The properties panel starts CLOSED, and this is arithmetic rather than taste:
// the page is 816px plus a 250px note gutter, so with both panels open the
// document needs 1566px before it stops being scrolled sideways. A laptop does
// not have that. It opens on ] or the toolbar button, and slides makes the same
// trade on a phone by booting with both panels collapsed.
if (window.innerWidth < 1566) document.querySelector('.t-main')!.classList.add('t-props-off');
// A phone starts on the PAGE, as slides does below 700px: the outline is one
// tap away (the bar's panel button, or [), and opening on half a page of it
// left a 200px sliver of document.
if (window.innerWidth < 700) document.querySelector('.t-main')!.classList.add('t-side-off');

for (const f of readyFns()) f(featureCtx);
// Live collaboration (bento-sync) — dormant unless the doc carries collab
// creds or the user opts in via the Share button; see src/collab.ts.
initCollab(store, editor);
}   // boot()
