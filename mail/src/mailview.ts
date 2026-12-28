// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The mail view: folders and labels, a list of conversations, and a reader,
// over the mail stored in the document.
//
// WHAT IS WHERE. The document holds the mail (`folders[].messages[]`) and the
// labels. Everything the view works out from it is kept in memory and thrown
// away: the conversations (thread.ts), the body-text search index, parsed
// bodies (a small cache: a message is parsed when it is opened, never to draw
// a list). What the viewer chose (the folder open, images allowed for a
// sender, the address they write from) is viewer state, never in the file.
//
// EVERY CHANGE IS ONE COMMIT, so one undo takes back one thing the person did.
//
// WHAT AN ACTION ACTS ON is decided in one place, targets(), and is always
// something the person can see is chosen: the row a menu or a swipe is on; else
// the open conversation, ALONE; else the picked ones, all of them; else the one
// under the cursor. Picking puts an open conversation away, so the last thing
// done is what counts, and the picks end with the list they were made in.
//
// A MAILBOX IS BIG. The list draws a window of rows and grows as it is
// scrolled; a file with ten thousand messages builds its conversations in a
// few milliseconds from the stored summaries and never reads a body to do it.
// An archive, a delete, a star or a read does not even do that: the commit
// says what it touched, the conversations are patched and only those rows are
// redrawn (thread.ts moveInThreads, listsync.ts). scripts/test-mail-speed-
// browser.mjs holds keypress to paint on 20,000 messages to bounds.
//
// Nothing a message says is ever parsed as markup in this document: see
// mail-reader.ts for how a body is shown.

import './mailview.css';
import { el } from './chrome.ts';
import { t } from './i18n.ts';
import type { AppContext, View } from './ctx.ts';
import type { Folder, FolderRole, Label, MailDoc, StoredMessage } from './model.ts';
import { uid } from './model.ts';
import { parseMessage, binaryToBytes, type ParsedMessage } from './mime.ts';
import {
  buildThreads, threadsIn, threadsLabelled, threadUnread, threadStarred, isApart, moveInThreads,
  type Thread, type ThreadIndex, type ThreadMessage,
} from './thread.ts';
import { parseQuery, matches, bodyText, narrows, type Query } from './search.ts';
import { markRow, paintMatchNote } from './search-ui.ts';
import { syncRows } from './listsync.ts';
import { inboxZero, noMatches, nothingHere } from './emptystate.ts';
import {
  icon, iconButton, textButton, openDialog, confirmDialog, openMenu, closeTop, overlayOpen, focusReturning,
  listDate, fullDate, count, download, safeName, mem, hex, LABEL_COLORS, type MenuItem, exportOut, decoded } from './mail-ui.ts';
import { createReader, showSource, type MessageAction, type ReaderEnv } from './mail-reader.ts';
import { openComposer, myAddress, replyDraft, forwardDraft, editDraft, mailtoDraft } from './mail-compose.ts';
import { readMailFiles, knownKeys, placeImport } from './mail-import.ts';
import { askTakeout, askFit, sayTooFull, type LeftOut } from './takeout-ui.ts';
import { docCost, limitInForce, sharedCosts, nearlyFullText } from './capacity.ts';
import { isBodySealed } from '../../kernel/src/save.ts';
import { mountPersonPane } from './people-pane.ts';
import { buildMbox, exportedFolders } from './mail-export.ts';
import type { Command } from './commands.ts';
import { withoutRemote } from './remote.ts';
import { announce, said } from './announce.ts';
import { rowLabel, focusLost, paintRoving } from './mail-a11y.ts';
import { inboxRows, snoozedRows, laterRows, onMove, snoozedNow, remindOf, laterOf, setField } from './snooze.ts';
import { mountSnooze, snoozeMarks, sideIcon } from './mail-snooze.ts';
import { createSplits, LIST_IDS, type ListId } from './screener.ts';
import { classifier } from './rules.ts';
import { createNotes } from './mail-notes.ts';
import { createFilesView } from './files-view.ts';
import { searchesSection, saveSearchDialog, keepButtonKeys } from './saved-search-ui.ts';
import { mountHandover } from './handover-ui.ts';
import { sideLists, onSideLists, setSideListOpener } from './sidelists.ts';
import { mountAnswer, answerButton } from './answer.ts';
import { mailGoCommands } from './goto.ts';
import { wireMailMenus } from './mailctx.ts';
import { bindSwipe } from './touch.ts';
import { mountLayout, rowHeight } from './layout.ts';
import { mountMuteUi } from './mute-ui.ts';
import { muteKeys, overrule, route, threadMuted } from './mute.ts';
import { findNudges, automated, dismissedKeys, addDismissal, myAddresses, type Nudge } from './nudges.ts';
import { nudgesOn, nudgeLine } from './nudges-ui.ts';

export { registerMessageCard } from './mail-reader.ts';
export type { MessageCard } from './mail-reader.ts';

const ROLE_ORDER: FolderRole[] = ['inbox', 'drafts', 'sent', 'archive', 'spam', 'trash'];
const ROLE_ICON: Record<FolderRole, string> = { inbox: 'inbox', drafts: 'drafts', sent: 'sent', archive: 'archive', spam: 'spam', trash: 'trash' };
const WINDOW = 200;
const PARSE_CACHE = 24;

/** 'snoozed', 'later' and 'muted' are lists made from the mail, not folders (snooze.ts,
 *  mute.ts);
 *  'list' is one of the screener's virtual lists (screener.ts) or a sidebar
 *  list another module keeps (sidelists.ts). */
type Selection = { kind: 'folder' | 'label' | 'snoozed' | 'later' | 'list' | 'muted' | 'nudges'; id: string };
type Pane = 'folders' | 'list' | 'reader';

export function mountMailView(root: HTMLElement, ctx: AppContext): View {
  const { store } = ctx;

  // ───────────────────────────────────────────────────────────── state
  let sel: Selection = { kind: 'folder', id: store.doc.folders.find((f) => f.role === 'inbox')?.id ?? store.doc.folders[0]?.id ?? '' };
  /** the screener's list that is open, when one is ('list' also covers sidelists.ts) */
  const splitList = (): ListId | null => (sel.kind === 'list' && LIST_IDS.includes(sel.id as ListId) ? sel.id as ListId : null);
  let queryText = '';
  let query: Query | null = null;
  let index: ThreadIndex = { threads: [], of: new Map() };
  let rows: Thread[] = [];
  let rowAt = new Map<string, number>();
  let limit = WINDOW;
  /** a message id inside the conversation the cursor is on / the one that is open */
  let cursorMsg = '';
  let openMsg = '';
  let importing = false;
  /** the conversations picked (thread ids), always ones the list shows */
  const picked = new Set<string>();
  /** the last one picked by hand: where a Shift-click's range starts */
  let pickAnchor = '';
  /** the list the picks were made in (listKey) */
  let pickedIn = '';
  let tz = ctx.viewerTz();
  /** the conversations nudged in the list on screen, by thread id (nudges.ts) */
  let nudgeOf = new Map<string, Nudge>();

  // ─────────────────────────────── speed: what a commit of ours touched
  // An action that knows what it changed says so before it commits, and the
  // refresh that follows patches the conversations and the rows it touched
  // instead of rebuilding twenty thousand messages' worth (thread.ts
  // moveInThreads, listsync.ts). Any other change (undo, an import, a draft,
  // another view's commit) carries no hint and rebuilds everything, as before.
  type Hint = { touched: string[]; move?: { ids: Set<string>; role: FolderRole | null; folderId: string } };
  let hint: Hint | null = null;
  const commitWith = (h: Hint, fn: () => void) => { hint = h; try { fn(); } finally { hint = null; } };

  // Role names are the app's words, in the viewer's language; other folders
  // carry the name the person gave them.
  const roleName = (r: FolderRole): string => ({
    inbox: t('Inbox'), drafts: t('Drafts'), sent: t('Sent'), archive: t('Archive'), spam: t('Spam'), trash: t('Trash'),
  })[r];
  const folderName = (f: Folder): string => (f.role ? roleName(f.role) : f.name);
  const folderById = (id: string): Folder | undefined => store.doc.folders.find((f) => f.id === id);
  const currentFolder = (): Folder | undefined => (sel.kind === 'folder' && !query ? folderById(sel.id) : undefined);
  const orderedFolders = (): Folder[] => {
    const rank = (f: Folder) => (f.role ? ROLE_ORDER.indexOf(f.role) : ROLE_ORDER.length);
    return store.doc.folders.slice().sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
  };

  // ───────────────────────────────────── parsed bodies: a small LRU cache
  const parsed = new Map<string, { raw: string; p: ParsedMessage }>();
  function parse(m: StoredMessage): ParsedMessage {
    const hit = parsed.get(m.id);
    if (hit && hit.raw === m.raw) { parsed.delete(m.id); parsed.set(m.id, hit); return hit.p; }
    const p = parseMessage(m.raw);
    parsed.set(m.id, { raw: m.raw, p });
    if (parsed.size > PARSE_CACHE) parsed.delete(parsed.keys().next().value!);
    return p;
  }

  // ─────────────────────── who has written before: for the reader's notices
  let senders: { count: Map<string, number>; names: Map<string, Set<string>> } | null = null;
  function senderIndex() {
    if (senders) return senders;
    const cnt = new Map<string, number>();
    const names = new Map<string, Set<string>>();
    for (const f of store.doc.folders) {
      for (const m of f.messages) {
        const a = m.sum.from;
        if (!a || m.flags.draft) continue;
        cnt.set(a, (cnt.get(a) ?? 0) + 1);
        // Junk does not get to be "someone you know".
        if (isApart(f) || !m.sum.fromName) continue;
        const key = m.sum.fromName.trim().toLowerCase();
        if (!key) continue;
        let set = names.get(key);
        if (!set) names.set(key, set = new Set());
        set.add(a);
      }
    }
    return (senders = { count: cnt, names });
  }

  // An earlier development build remembered senders whose images always
  // loaded. From is not authenticated, so nothing reads that now: remove it.
  mem.del(`bento-mail-remote-${store.doc.docId}`);

  // ─────────────────────────── body text for search, built in idle time
  // Memory only, never written to the document: it is derived, it is large,
  // and for a password-protected file it would be plaintext on disk.
  const bodies = new Map<string, { n: number; text: string }>();
  let bodiesRev = 0;
  let indexing = false;
  const idle: (fn: (d?: { timeRemaining(): number }) => void) => void =
    typeof requestIdleCallback === 'function'
      ? (fn) => { requestIdleCallback(fn, { timeout: 2000 }); }
      : (fn) => { setTimeout(() => fn(), 60); };
  function indexBodies() {
    if (indexing) return;
    indexing = true;
    let fi = 0, mi = 0, added = 0;
    const step = (deadline?: { timeRemaining(): number }) => {
      const started = performance.now();
      const more = () => (deadline ? deadline.timeRemaining() > 2 : true) && performance.now() - started < 12;
      const folders = store.doc.folders;
      while (fi < folders.length) {
        const list = folders[fi].messages;
        while (mi < list.length) {
          const m = list[mi++];
          const have = bodies.get(m.id);
          if (have && have.n === m.raw.length) continue;
          const p = parseMessage(m.raw);
          bodies.set(m.id, { n: m.raw.length, text: bodyText(p.text, p.html) });
          bodiesRev++;
          added++;
          if (!more()) { idle(step); return; }
        }
        fi++; mi = 0;
      }
      indexing = false;
      // forget what is no longer in the file
      if (bodies.size > 0) {
        const live = new Set<string>();
        for (const f of folders) for (const m of f.messages) live.add(m.id);
        for (const id of Array.from(bodies.keys())) if (!live.has(id)) bodies.delete(id);
      }
      // a search that was waiting on body text gets its late hits
      if (added && query) { renderList(true); paintHits(); }
    };
    idle(step);
  }
  const bodyOf = (id: string): string | undefined => bodies.get(id)?.text;

  // ───────────────────────────────────────────────────────────── skeleton
  const view = el('div', 'mv');
  view.dataset.pane = 'list';
  const side = el('nav', 'mv-side');
  side.setAttribute('aria-label', t('Folders and labels'));
  // Enter on a focused sidebar button presses it, never the list's Enter
  keepButtonKeys(side);
  const listPane = el('section', 'mv-list');
  const readPane = el('section', 'mv-read');
  view.append(side, listPane, readPane);
  root.append(view);

  const drawn = (n: Element): boolean => n.getClientRects().length > 0;
  // A conversation the viewer can no longer see (reading pane off, or a phone,
  // when the list or the folders take its place) is closed: the keys must act
  // on the row under the cursor, not on a hidden conversation. While the whole
  // mail view is hidden (the calendar is shown) nothing can be told: shown() asks again.
  function closeUnseen() {
    if (!openMsg || view.dataset.pane === 'reader' || !drawn(view) || drawn(readPane)) return;
    openMsg = '';
    renderReader();
    paintMarks();
  }
  // Where the list was when a conversation took its place: a hidden list can
  // forget its scroll position. A list that stayed on screen is left alone.
  let listTop = 0;
  const setPane = (p: Pane) => {
    const was = drawn(listPane);
    if (was) listTop = rowsBox.scrollTop;
    view.dataset.pane = p;
    closeUnseen();
    if (was || !drawn(listPane)) return;
    if (!rowsBox.scrollTop && listTop) rowsBox.scrollTop = listTop;
    revealCursor();
  };

  // ── list pane
  const searchBox = el('div', 'mv-search');
  const search = el('input', 'mv-search-input');
  search.type = 'search';
  search.placeholder = t('Search mail');
  search.title = t('Search (/). Try from:ana OR from:bo, has:attachment, filename:pdf, newer_than:7d, (a OR b) -c. Press ? for every search word');
  search.setAttribute('aria-label', t('Search mail'));
  search.autocomplete = 'off';
  search.spellcheck = false;
  searchBox.append(icon('search', 15), search);
  const listHead = el('div', 'mv-list-head');
  const toFolders = iconButton('back', t('Folders'), () => setPane('folders'));
  toFolders.classList.add('mv-narrow-only');
  const listTitle = el('h2', 'mv-list-title');
  listTitle.id = 'mv-list-title';
  const listCount = el('span', 'mv-list-count');
  // Answer Reply later (answer.ts): shown at the top of the Reply later list
  const answerOpen = answerButton(() => answering.open());
  // while conversations are picked, this takes the list head's place
  const pickBar = el('div', 'mv-bulk');
  pickBar.setAttribute('role', 'toolbar');
  pickBar.setAttribute('aria-label', t('Selected conversations'));
  pickBar.hidden = true;
  const pickCount = el('span', 'mv-bulk-count');
  listHead.append(toFolders, listTitle, listCount, answerOpen, pickBar);
  const rowsBox = el('div', 'mv-rows');
  rowsBox.setAttribute('role', 'listbox');
  rowsBox.setAttribute('aria-labelledby', listTitle.id);
  rowsBox.tabIndex = -1;
  listPane.append(searchBox, listHead, rowsBox);

  // the split inbox and new-sender screening (screener.ts, rules.ts)
  const splits = createSplits({
    ctx, list: rowsBox,
    me: () => myAddress()?.addr ?? '',
    tz: () => tz,
    index: () => index,
    inboxShown: () => !query && !files.active() && sel.kind === 'folder' && folderById(sel.id)?.role === 'inbox',
    listShown: () => (query ? null : splitList()),
    // another split: the cursor goes, as in select(), or a key such as e would
    // act on a conversation in the split just left, which nobody can see
    redraw: () => { cursorMsg = ''; renderList(); },
    showList: (id) => select({ kind: 'list', id }),
    target: () => target(),
    stepPast: (th) => passBy(th),
    searchText: () => search.value.trim(),
  });
  listPane.insertBefore(splits.strip, rowsBox);
  // ── the Files view takes the list pane's place (files-view.ts)
  const files = createFilesView({
    ctx, open: (id) => openAtMessage(id), back: () => setPane('folders'), reading: () => !!openMsg,
  });
  listPane.append(files.root);
  function showFiles(on: boolean) {
    searchBox.hidden = listHead.hidden = rowsBox.hidden = on;
    if (on) { cursorMsg = ''; clearPicks(); files.enter(); } else files.leave();
  }
  // ── Save search, beside the search field (saved-search-ui.ts)
  const saveSearch = iconButton('plus', t('Save this search'), () => { if (query) saveSearchDialog(ctx, queryText); });
  saveSearch.classList.add('mvs-save');
  searchBox.append(keepButtonKeys(saveSearch));

  // ── reader pane
  const toolbar = el('div', 'mv-toolbar');
  const scroller = el('div', 'mv-read-scroll');
  const readHead = el('div', 'mv-read-head');
  const emptyRead = el('div', 'mv-read-empty');
  const replyBar = el('div', 'mv-replybar');
  readPane.append(toolbar, scroller, emptyRead);
  // Tab into a message's frame, here or in Answer Reply later: Chrome and
  // Firefox bring it into view, WebKit leaves it where it is, so the page keys
  // would scroll one nobody can see. The window's blur is the only sign of it
  // this page gets. Only right after a Tab: a click must never move the page.
  let tabAt = -1e9;
  addEventListener('keydown', (e) => { if (e.key === 'Tab') tabAt = performance.now(); }, true);
  addEventListener('blur', () => {
    const f = document.activeElement;
    if (performance.now() - tabAt < 100 && f?.matches('iframe.m-frame')) f.scrollIntoView({ block: 'nearest' });
  });

  const readerEnv: Omit<ReaderEnv, 'act'> = {
    ctx, parse,
    fromCount: (a) => senderIndex().count.get(a) ?? 0,
    nameTwin: (name, addr) => {
      const set = senderIndex().names.get(name.trim().toLowerCase());
      if (!set) return '';
      for (const a of set) if (a !== addr) return a;
      return '';
    },
    me: () => myAddress()?.addr ?? '',
    mailto: (href) => openComposer(ctx, mailtoDraft(href)),
    folderName,
    currentFolderId: () => currentFolder()?.id ?? '',
  };
  const reader = createReader({ ...readerEnv, act: (what, item) => messageAction(what, item) }, scroller);
  const notes = createNotes({
    ctx, index: () => index, target: () => target(), opened: () => openedThread(), open: (th) => openThread(th), tz: () => tz,
  });
  scroller.append(readHead, notes.box, reader.root, replyBar);

  // who the open conversation is with (people-pane.ts)
  const people = mountPersonPane({
    ctx, parse, threads: () => index, open: (th) => openThread(th),
    me: () => [myAddress()?.addr ?? '', ...store.doc.accounts.map((a) => a.address ?? '')],
    compose: (name, addr) => openComposer(ctx, { to: [{ name, addr }], cc: [], subject: '', text: '' }),
  }, readPane);

  // ───────────────────────────────────────────────────────────── sidebar
  const fileInput = el('input');
  fileInput.type = 'file';
  fileInput.multiple = true;
  fileInput.hidden = true;
  fileInput.className = 'mv-file';
  fileInput.addEventListener('change', () => {
    const files = Array.from(fileInput.files ?? []);
    fileInput.value = '';
    if (files.length) void importFiles(files);
  });

  function renderSide() {
    const unread = new Map<string, number>();
    const total = new Map<string, number>();
    const labelUnread = new Map<string, number>();
    const at = Date.now();
    const asleep = (m: StoredMessage): boolean => { const th = index.of.get(m.id); return !!th && snoozedNow(th, at); };
    for (const f of store.doc.folders) {
      let n = 0;
      for (const m of f.messages) {
        if (m.flags.seen || m.flags.draft) continue;
        if (f.role !== 'inbox' || !asleep(m)) n++;   // the inbox does not list what is snoozed
        if (!isApart(f)) for (const l of m.labels) labelUnread.set(l, (labelUnread.get(l) ?? 0) + 1);
      }
      unread.set(f.id, n);
      total.set(f.id, f.messages.length);
    }

    const item = (ico: SVGSVGElement | HTMLElement, name: string, n: number, active: boolean, pick: () => void, bold = true): HTMLButtonElement => {
      const b = el('button', 'mv-side-item');
      b.type = 'button';
      if (active) b.setAttribute('aria-current', 'true');
      b.append(ico, el('span', 'mv-side-name', name));
      if (n > 0) b.append(el('span', bold ? 'mv-side-count' : 'mv-side-count mv-side-count-quiet', count(n)));
      b.addEventListener('click', pick);
      return b;
    };

    const top = el('div', 'mv-side-top');
    const compose = textButton(t('New message'), () => openComposer(ctx, { to: [], cc: [], subject: '', text: '' }), 'mv-primary mv-compose-btn');
    compose.prepend(icon('compose', 15));
    compose.title = t('New message (c)');
    compose.dataset.cmd = 'mail.compose';
    top.append(compose);

    const folders = el('div', 'mv-side-group');
    for (const f of orderedFolders()) {
      const drafts = f.role === 'drafts';
      const b = item(icon(f.role ? ROLE_ICON[f.role] : 'folder'), folderName(f),
        drafts ? total.get(f.id) ?? 0 : (unread.get(f.id) ?? 0) - (f.role === 'inbox' ? splits.heldUnread() : 0),
        !query && !files.active() && sel.kind === 'folder' && sel.id === f.id, () => select({ kind: 'folder', id: f.id }), !drafts);
      b.dataset.folder = f.id;
      if (f.role) b.dataset.role = f.role;
      folders.append(b);
      if (f.role === 'inbox') {
        for (const v of ['snoozed', 'later'] as const) {
          const n = (v === 'snoozed' ? snoozedRows(index.threads, Date.now()) : laterRows(index.threads)).length;
          const vb = item(sideIcon(v), v === 'snoozed' ? t('Snoozed') : t('Reply later'), n, !query && !files.active() && sel.kind === v, () => select({ kind: v, id: '' }), false);
          vb.dataset.virtual = v;
          folders.append(vb);
        }
        // the New senders and Screened out lists sit under the inbox (screener.ts)
        folders.append(...splits.sideItems(!query && !files.active() ? splitList() : null));
        if (nudgesOn()) {
          const fu = item(icon('reply'), t('Follow up'), currentNudges().length, !query && !files.active() && sel.kind === 'nudges',
            () => select({ kind: 'nudges', id: '' }), false);
          fu.classList.add('mv-side-nudges');
          folders.append(fu);
        }
      }
    }
    for (const l of sideLists()) {
      if (!l.shown()) continue;
      const b = item(icon(l.icon), l.name(), l.count(), !query && !files.active() && sel.kind === 'list' && sel.id === l.id, () => select({ kind: 'list', id: l.id }), false);
      b.dataset.list = l.id;
      folders.append(b);
    }

    const filesItem = item(icon('clip'), t('Files'), 0, files.active(), () => { select(sel); showFiles(true); renderSide(); });
    filesItem.classList.add('mvf-side');
    keepButtonKeys(filesItem);
    filesItem.title = t('Every attachment in this mailbox (F)');
    folders.append(filesItem);
    const searches = searchesSection({
      ctx, tz: () => tz, body: bodyOf, current: () => (query && !files.active() ? queryText : ''),
      open: (v) => { select(sel); search.value = v.query; runSearch(); },
    });
    saveSearch.hidden = !query;

    const labelsHead = el('div', 'mv-side-head');
    labelsHead.append(el('span', '', t('Labels')), iconButton('plus', t('New label'), () => labelDialog(null)));
    const labels = el('div', 'mv-side-group');
    for (const l of store.doc.labels) {
      const dot = el('span', 'mv-dot');
      dot.style.background = hex(l.color) || 'var(--muted)';
      const row = el('div', 'mv-side-row');
      const b = item(dot, l.name, labelUnread.get(l.id) ?? 0, !query && !files.active() && sel.kind === 'label' && sel.id === l.id, () => select({ kind: 'label', id: l.id }));
      b.dataset.label = l.id;
      const edit = iconButton('edit', t('Rename, recolour or delete this label'), () => labelDialog(l));
      edit.classList.add('mv-side-edit');
      row.append(b, edit);
      labels.append(row);
    }
    if (!store.doc.labels.length) labels.append(el('div', 'mv-side-none', t('No labels yet')));

    const foot = el('div', 'mv-side-foot');
    const imp = iconButton('import', t('Import .eml or .mbox files. You can also drop them anywhere on this window.'), () => fileInput.click(), t('Import'));
    imp.classList.add('mv-import-btn');
    foot.append(imp, fileInput);

    const scroll = el('div', 'mv-side-scroll');
    scroll.append(folders, ...searches, labelsHead, labels, muteUi.side(!query && !files.active() && sel.kind === 'muted'));
    // only a folder picked with the KEYBOARD keeps focus: after a click, j / k
    // and Enter belong to the list, not to the button that was clicked
    const was = sideKeyFocus();
    side.replaceChildren(top, scroll, foot);
    // a folder picked with the keyboard keeps focus across the redraw
    const again = was?.dataset.folder ? folders.querySelector<HTMLElement>(`[data-folder="${CSS.escape(was.dataset.folder)}"]`)
      : was?.dataset.label ? labels.querySelector<HTMLElement>(`[data-label="${CSS.escape(was.dataset.label)}"]`) : null;
    again?.focus({ preventScroll: true });
  }

  function labelDialog(label: Label | null) {
    const name = el('input', 'mv-input');
    name.type = 'text';
    name.value = label?.name ?? '';
    name.maxLength = 60;
    name.placeholder = t('Label name');
    name.setAttribute('aria-label', t('Label name'));
    let color = hex(label?.color) || LABEL_COLORS[store.doc.labels.length % LABEL_COLORS.length];
    const swatches = el('div', 'mv-swatches');
    swatches.setAttribute('role', 'radiogroup');
    swatches.setAttribute('aria-label', t('Colour'));
    const paint = () => { for (const s of Array.from(swatches.children)) s.setAttribute('aria-checked', String((s as HTMLElement).dataset.color === color)); };
    for (const c of LABEL_COLORS) {
      const s = el('button', 'mv-swatch');
      s.type = 'button';
      s.setAttribute('role', 'radio');
      s.setAttribute('aria-label', c);
      s.dataset.color = c;
      s.style.background = c;
      s.addEventListener('click', () => { color = c; paint(); });
      swatches.append(s);
    }
    paint();
    const err = el('div', 'mv-field-err');
    const save = (): void | false => {
      const n = name.value.trim();
      if (!n) { err.textContent = t('Give the label a name.'); name.focus(); return false; }
      if (store.doc.labels.some((l) => l.id !== label?.id && l.name.toLowerCase() === n.toLowerCase())) {
        err.textContent = t('There is already a label with that name.'); name.focus(); return false;
      }
      if (label) {
        if (n === label.name && color === label.color) return;
        store.commit((doc) => { const l = doc.labels.find((x) => x.id === label.id); if (l) { l.name = n; l.color = color; } }, t('Edit label'));
      } else {
        store.commit((doc) => {
          let id = uid('l');
          while (doc.labels.some((l) => l.id === id)) id = uid('l');
          doc.labels.push({ id, name: n, color });
        }, t('New label'));
      }
    };
    const actions = [{ label: label ? t('Save') : t('Create'), kind: 'primary' as const, run: save }];
    const dlg = openDialog({
      title: label ? t('Edit label') : t('New label'), cls: 'mv-labeldlg', body: [name, swatches, err],
      actions: label ? [{
        label: t('Delete label'), kind: 'danger' as const,
        tip: t('Removes the label from every message. The messages stay.'),
        run: () => deleteLabel(label.id),
      }, ...actions] : actions,
    });
    name.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); if (save() !== false) dlg.close(); } });
  }

  function deleteLabel(id: string) {
    store.commit((doc) => {
      doc.labels = doc.labels.filter((l) => l.id !== id);
      for (const f of doc.folders) for (const m of f.messages) if (m.labels.includes(id)) m.labels = m.labels.filter((x) => x !== id);
    }, t('Delete label'));
    if (sel.kind === 'label' && sel.id === id) select({ kind: 'folder', id: store.doc.folders.find((f) => f.role === 'inbox')?.id ?? store.doc.folders[0]?.id ?? '' });
  }

  // ─────────────────────────────────────────────────────────────── list
  /** the last search's results: typing one more letter only looks again at these */
  let lastSearch: { q: Query; rows: Thread[]; index: ThreadIndex; rev: number } | null = null;
  function computeRows() {
    nudgeOf = new Map();
    if (query) {
      const q = query;
      const labels = store.doc.labels;
      const prev = lastSearch;
      const from = prev && prev.index === index && prev.rev === bodiesRev && narrows(prev.q, q) ? prev.rows : index.threads;
      rows = from.filter((th) => { const n = notes.search(th); return th.items.some((it) => matches(q, it.msg, { folder: it.folder, labels, tz, body: bodyOf, ...n })); });
      lastSearch = { q, rows, index, rev: bodiesRev };
    } else if (sel.kind === 'list') rows = splitList() ? splits.listRows(splitList()!) : [];
    else if (sel.kind === 'label') rows = threadsLabelled(index, sel.id);
    else if (sel.kind === 'nudges') { rows = currentNudges().map((n) => n.thread); for (const n of currentNudges()) nudgeOf.set(n.thread.id, n); }
    else if (sel.kind === 'snoozed') rows = snoozedRows(index.threads, Date.now());
    else if (sel.kind === 'later') rows = laterRows(index.threads);
    else if (sel.kind === 'muted') { const keys = muteKeys(store.doc); rows = index.threads.filter((th) => threadMuted(th, keys)); }
    else {
      rows = threadsIn(index, sel.id);
      if (folderById(sel.id)?.role === 'inbox') {
        rows = splits.inboxRows(inboxRows(rows, index.threads, Date.now()));
        // nudged conversations float to the top, each in the split it belongs to
        const nudged = splits.inboxRows(currentNudges().map((n) => n.thread));
        const up = new Set(nudged);
        if (nudged.length) rows = [...nudged, ...rows.filter((th) => !up.has(th))];
        for (const n of currentNudges()) if (up.has(n.thread)) nudgeOf.set(n.thread.id, n);
      }
    }
    rowAt = new Map();
    rows.forEach((th, i) => rowAt.set(th.id, i));
    // Picks belong to the list they were made in: another folder, label, split
    // or search ends them, however it came about, and so does leaving the list.
    const key = listKey();
    if (key !== pickedIn) { picked.clear(); pickedIn = key; }
    for (const id of picked) if (!rowAt.has(id)) picked.delete(id);
    if (!picked.has(pickAnchor)) pickAnchor = '';
  }
  const listKey = (): string => (query ? `search ${queryText}` : JSON.stringify([sel.kind, sel.id, currentFolder()?.role === 'inbox' ? splits.current() : '']));

  const shortName = (m: StoredMessage, me: string): string => {
    if (m.flags.draft) return t('Draft');
    if (me && m.sum.from === me) return t('me');
    return m.sum.fromName || m.sum.from.split('@')[0] || t('(no sender)');
  };

  function rowFor(th: Thread, now: number, me: string, folder: Folder | undefined): HTMLElement {
    const last = th.items[th.items.length - 1].msg;
    const unread = threadUnread(th);
    const row = el('div', 'mv-row');
    row.setAttribute('role', 'option');
    row.dataset.key = th.id;
    if (unread) row.classList.add('mv-unread');

    // who: in Sent and Drafts the other side is the news, elsewhere the senders
    let whoText: string;
    if (folder && (folder.role === 'sent' || folder.role === 'drafts')) {
      const to = last.sum.to.slice(0, 3).join(', ');
      whoText = to ? t('To: {names}', { names: to }) : (folder.role === 'drafts' ? t('Draft') : t('(no recipients)'));
    } else {
      const names: string[] = [];
      for (const it of th.items) { const n = shortName(it.msg, me); if (!names.includes(n)) names.push(n); }
      whoText = names.length > 3 ? `${names[0]} … ${names[names.length - 2]}, ${names[names.length - 1]}` : names.join(', ');
    }
    const from = el('span', 'mv-row-from', whoText);
    const top = el('div', 'mv-row-top');
    top.append(from);
    if (th.items.length > 1) top.append(el('span', 'mv-row-n', count(th.items.length)));
    const marks = el('span', 'mv-row-marks');
    if (th.items.some((it) => it.msg.flags.draft) && !(folder && folder.role === 'drafts')) marks.append(el('span', 'mv-pill mv-pill-draft', t('Draft')));
    if (th.items.some((it) => it.msg.sum.cal)) { const c = icon('calendar', 13); c.classList.add('mv-mark'); const s = el('span', 'mv-mark-box'); s.title = t('Has an invitation'); s.append(c); marks.append(s); }
    if (th.items.some((it) => it.msg.sum.att > 0)) { const s = el('span', 'mv-mark-box'); s.title = t('Has an attachment'); s.append(icon('clip', 13)); marks.append(s); }
    marks.prepend(...snoozeMarks(th, now, tz));
    const noted = notes.rowMark(th);
    if (noted) marks.append(noted);
    const date = el('time', 'mv-row-date', listDate(th.latest, tz, now));
    date.title = fullDate(th.latest, tz);
    top.append(marks, date);

    const subject = el('div', 'mv-row-subject', notes.subject(th));
    if (notes.of(th).subject) subject.title = t('Original subject: {subject}', { subject: th.items[0].msg.sum.subject || t('(no subject)') });
    const snip = el('div', 'mv-row-snip');
    const ids = new Set<string>();
    for (const it of th.items) for (const l of it.msg.labels) ids.add(l);
    if (ids.size) {
      for (const l of store.doc.labels) {
        if (!ids.has(l.id) || (sel.kind === 'label' && !query && sel.id === l.id)) continue;
        const chip = el('span', 'mv-chip', l.name);
        chip.style.setProperty('--c', hex(l.color) || 'var(--muted)');
        snip.append(chip);
        snip.classList.add('mv-row-snip-labels');
      }
    }
    snip.append(el('span', 'mv-row-sniptext', last.sum.snippet));

    const main = el('div', 'mv-row-main');
    main.append(top, subject, snip);
    const nudge = nudgeOf.get(th.id);
    if (nudge) { row.classList.add('mv-nudged'); main.append(nudgeLine(nudge, ctx.commands.keyText('mail.nudge-dismiss'))); }
    const starred = threadStarred(th);
    const star = el('button', 'mv-star');
    star.type = 'button';
    star.setAttribute('aria-pressed', String(starred));
    star.title = starred ? t('Remove star') : t('Add star (s)');
    star.setAttribute('aria-label', star.title);
    star.dataset.cmd = 'mail.star';
    star.append(icon('star', 15));
    star.tabIndex = -1;
    row.append(el('span', 'mv-row-dot'), main, star);
    row.tabIndex = -1;
    row.setAttribute('aria-label', rowLabel({
      who: whoText, subject: subject.textContent ?? '', date: date.title, unread, starred, messages: th.items.length,
      attachment: th.items.some((it) => it.msg.sum.att > 0), invitation: th.items.some((it) => !!it.msg.sum.cal), draft: th.items.some((it) => it.msg.flags.draft),
    }));
    if (query) markRow(row, query);
    return row;
  }

  /** A row's pick box, made when it is first wanted (the pointer is on the row,
   *  or picking has begun): two hundred of them cost a list 9 ms to draw. */
  function tickOf(row: HTMLElement): HTMLElement {
    const have = row.querySelector<HTMLElement>('.mv-tick');
    if (have) return have;
    const b = el('button', 'mv-tick');
    b.type = 'button';
    b.tabIndex = -1;
    b.title = t('Select (x). Shift-click selects a range.');
    b.setAttribute('aria-label', t('Select'));
    b.setAttribute('aria-pressed', 'false');
    b.append(icon('check', 11));
    row.append(b);
    return b;
  }

  function paintMarks() {
    const cur = index.of.get(cursorMsg)?.id ?? '';
    const open = index.of.get(openMsg)?.id ?? '';
    // the list is drawn in windows and patched in place (syncRows), so each
    // option's place among ALL the conversations is set here, after either
    const size = String(rows.length);
    let pos = 0;
    for (const n of Array.from(rowsBox.children) as HTMLElement[]) {
      if (!n.dataset.key) continue;
      const at = String(++pos);
      if (n.getAttribute('aria-posinset') !== at) n.setAttribute('aria-posinset', at);
      if (n.getAttribute('aria-setsize') !== size) n.setAttribute('aria-setsize', size);
      n.classList.toggle('mv-cursor', n.dataset.key === cur);
      n.classList.toggle('mv-open', n.dataset.key === open);
      // unchanged attributes are not written: each write restyles the row
      const chosen = picked.has(n.dataset.key);
      if (n.classList.contains('mv-picked') !== chosen) {
        n.classList.toggle('mv-picked', chosen);
        tickOf(n).setAttribute('aria-pressed', String(chosen));
      } else if (picked.size) tickOf(n);
      const on = String(picked.size ? chosen : n.dataset.key === cur);
      if (n.getAttribute('aria-selected') !== on) n.setAttribute('aria-selected', on);
      const isOpen = n.dataset.key === open;
      if (isOpen !== n.hasAttribute('aria-current')) { if (isOpen) n.setAttribute('aria-current', 'true'); else n.removeAttribute('aria-current'); }
    }
    paintRoving(rowsBox, cur);
    paintPicks();
  }

  // ─────────────────────────────────────────── picking several (x, *, clicks)
  /** Lists of rows only: not Files, a sidebar list, or the new senders' cards. */
  const pickable = (): boolean => !files.active() && !!rows.length && (!!query || sel.kind !== 'list' || splitList() === 'screened-out');

  function paintPicks() {
    const n = picked.size;
    if (pickBar.hidden !== !n) {
      pickBar.hidden = !n;
      listHead.classList.toggle('mv-picking', n > 0);
      rowsBox.classList.toggle('mv-picking', n > 0);
      if (n) rowsBox.setAttribute('aria-multiselectable', 'true'); else rowsBox.removeAttribute('aria-multiselectable');
    }
    if (n) pickCount.textContent = t('{n} selected', { n: count(n) });
  }

  /** After the picks changed: draw them, say how many, and put an open conversation away. */
  function pickedNow() {
    if (picked.size && openMsg) { openMsg = ''; setPane('list'); renderReader(); }
    paintMarks();
    announce(picked.size ? t('{n} selected', { n: count(picked.size) }) : t('Nothing selected'));
  }

  function togglePick(th: Thread, range = false) {
    if (!pickable() || !rowAt.has(th.id)) return;
    const a = range && pickAnchor ? rowAt.get(pickAnchor) : undefined;
    if (a !== undefined) {
      const b = rowAt.get(th.id)!;
      for (let i = Math.min(a, b); i <= Math.max(a, b); i++) picked.add(rows[i].id);
    } else {
      if (picked.has(th.id)) picked.delete(th.id); else picked.add(th.id);
      pickAnchor = picked.has(th.id) ? th.id : '';
    }
    cursorMsg = th.items[th.items.length - 1].msg.id;
    pickedNow();
  }

  function clearPicks(): boolean {
    if (!picked.size) return false;
    picked.clear();
    pickAnchor = '';
    pickedNow();
    return true;
  }

  /** Every conversation in the list; none when all of them are picked already. */
  function pickAll() {
    if (!pickable()) return;
    if (picked.size === rows.length) { clearPicks(); return; }
    for (const th of rows) picked.add(th.id);
    pickedNow();
  }

  /** The sidebar control that has focus, when it got there by the keyboard. */
  function sideKeyFocus(): HTMLElement | null {
    const a = document.activeElement as HTMLElement | null;
    return a && side.contains(a) && a.matches(':focus-visible') ? a : null;
  }

  /**
   * Put focus on the row under the cursor (the list's one tab stop). With no
   * cursor that is the first row, but focus put there does NOT select it: the
   * next j selects row 1 (Gmail), it does not skip to row 2.
   */
  let placingFocus = false;
  function focusRow() {
    const cur = cursorThread();
    const at = cur ? rowAt.get(cur.id) : undefined;
    // the cursor row may lie past the drawn window: draw up to it
    if (at !== undefined) while (at >= limit && limit < rows.length) grow();
    const stop = paintRoving(rowsBox, cur?.id ?? '');
    placingFocus = true;
    try { stop?.focus({ preventScroll: true }); } finally { placingFocus = false; }
  }

  function rowMaker(): (th: Thread) => HTMLElement {
    const now = Date.now();
    const me = myAddress()?.addr ?? '';
    const folder = currentFolder();
    // the New senders list is cards, one per sender (screener.ts)
    if (!query && sel.kind === 'list' && sel.id === 'new-senders') return (th) => splits.card(th);
    return (th) => rowFor(th, now, me, folder);
  }

  function appendRows(from: number, to: number) {
    const make = rowMaker();
    const frag = document.createDocumentFragment();
    for (let i = from; i < to; i++) frag.append(make(rows[i]));
    rowsBox.querySelector('.mv-more')?.remove();
    rowsBox.append(frag);
    moreButton(to);
  }

  function moreButton(to: number) {
    if (to < rows.length) {
      const more = textButton(t('Show more ({n} left)', { n: count(rows.length - to) }), () => grow(), 'mv-more');
      rowsBox.append(more);
    }
  }

  function grow() {
    if (limit >= rows.length) return;
    const from = limit;
    limit = Math.min(rows.length, limit + WINDOW);
    appendRows(from, limit);
    paintMarks();
  }

  function emptyState(): HTMLElement {
    if (query) return noMatches(queryText);
    const list = splitList();
    if (list) { const none = el('div', 'mv-rows-none'); none.append(...splits.empty(list)); return none; }
    if (sel.kind === 'snoozed' || sel.kind === 'later') {
      const none = el('div', 'mv-rows-none');
      none.append(el('p', '', sel.kind === 'snoozed'
        ? t('Nothing is snoozed. Press h on a conversation to snooze it, or b to be reminded if no one replies.')
        : t('Nothing to reply to later. Press l on a conversation to put it here.')));
      return none;
    }
    if (sel.kind === 'nudges') { const none = el('div', 'mv-rows-none'); none.append(el('p', '', t('Nothing is waiting on a follow-up.'))); return none; }
    const totalMail = store.doc.folders.reduce((n, x) => n + x.messages.length, 0);
    const f = currentFolder();
    if (totalMail && f?.role === 'inbox') { const now = Date.now(); return inboxZero(listDate(now, tz, now), fullDate(now, tz)); }
    return nothingHere(!totalMail);
  }

  /** Redraw the list. `keep` holds the scroll position and the window size,
   *  and updates the rows in place: only those in `dirty` (thread ids; null
   *  for all) are rebuilt, and a conversation that left collapses out. */
  function renderList(keep = false, dirty: Set<string> | null = null) {
    computeRows();
    const hadFocus = rowsBox.contains(document.activeElement);
    const side = !query && sel.kind === 'list' ? sideLists().find((l) => l.id === sel.id) : undefined;
    if (side) {
      answerOpen.hidden = true;
      listTitle.textContent = side.name();
      listCount.textContent = side.countText();
      const top = keep ? rowsBox.scrollTop : 0;
      rowsBox.replaceChildren();
      side.render(rowsBox);
      rowsBox.scrollTop = top;
      paintPicks();
      splits.paint();   // no split tabs over a list that is not the inbox
      return;
    }
    if (!keep) limit = WINDOW;
    const f = currentFolder();
    if (query) listTitle.textContent = t('Search results');
    else if (sel.kind === 'list') listTitle.textContent = splits.title(sel.id as ListId);
    else if (sel.kind === 'muted') listTitle.textContent = t('Muted');
    else if (sel.kind === 'nudges') listTitle.textContent = t('Follow up');
    else if (sel.kind === 'label') listTitle.textContent = store.doc.labels.find((l) => l.id === sel.id)?.name ?? t('Label');
    else if (sel.kind === 'snoozed') listTitle.textContent = t('Snoozed');
    else if (sel.kind === 'later') listTitle.textContent = t('Reply later');
    else listTitle.textContent = f ? folderName(f) : t('Mail');
    answerOpen.hidden = !!query || sel.kind !== 'later' || !rows.length;
    listCount.textContent = rows.length === 1 ? t('1 conversation') : t('{n} conversations', { n: count(rows.length) });
    if (!query && sel.kind === 'list' && sel.id === 'new-senders') listCount.textContent = rows.length === 1 ? t('1 sender') : t('{n} senders', { n: count(rows.length) });
    splits.paint();
    const lead = !query && splitList() ? splits.lead(splitList()!) : null;
    if (keep) {
      const to = Math.min(limit, rows.length);
      // syncRows keeps only rows: the screener's lead goes back on top after
      syncRows(rowsBox, rows.slice(0, to), (th) => th.id, rowMaker(), dirty, (k) => !rowAt.has(k));
      if (lead) rowsBox.prepend(lead);
      if (!rows.length) rowsBox.append(emptyState());
      else moreButton(to);
    } else {
      // read before the change, while the layout is clean: setting it forces one
      const scrolled = rowsBox.scrollTop !== 0;
      rowsBox.replaceChildren();
      if (lead) rowsBox.append(lead);
      if (!rows.length) rowsBox.append(emptyState());
      else appendRows(0, Math.min(limit, rows.length));
      if (scrolled) rowsBox.scrollTop = 0;
    }
    paintMarks();
    if (hadFocus) focusRow();
  }

  // a right-click opens the row's menu (mailctx.ts): it must not focus the row,
  // which would move the cursor there
  // and a Shift-click picks a range: it must not select the text between
  rowsBox.addEventListener('mousedown', (e) => { if (e.button === 2 || (e.shiftKey && pickable())) e.preventDefault(); });
  rowsBox.addEventListener('mouseover', (e) => {
    const row = (e.target as Element).closest<HTMLElement>('.mv-row');
    if (row?.dataset.key && pickable()) tickOf(row);
  });
  const touching = (): boolean => { try { return matchMedia('(hover: none)').matches; } catch { return false; } };
  rowsBox.addEventListener('click', (e) => {
    const target = e.target as Element;
    const row = target.closest<HTMLElement>('.mv-row');
    if (!row?.dataset.key) return;
    const th = index.of.get(row.dataset.key);
    if (!th) return;
    if (target.closest('.mv-star')) { toggleStar(th); return; }
    if (target.closest('.mv-nudge-x')) { dismissNudge(th); return; }
    // On a touch screen a tap goes on picking once it has begun, as phones do;
    // with a mouse a click opens, and the box, Shift, ⌘ or Ctrl picks.
    if (pickable() && (target.closest('.mv-tick') || e.shiftKey || e.metaKey || e.ctrlKey || (picked.size && touching()))) {
      togglePick(th, e.shiftKey);
      focusRow();   // also from the search box: the next key is for the picks, not a letter in the search
      return;
    }
    openThread(th);
  });
  // focus on a row puts the cursor there; focus on the box goes to the cursor row
  rowsBox.addEventListener('focusin', (e) => {
    const row = (e.target as Element).closest<HTMLElement>('.mv-row');
    if (e.target === rowsBox) { focusRow(); return; }
    if (placingFocus || focusReturning()) return;   // focusRow, or a dialog that closed, put it there: the cursor stays as it is
    if (row?.dataset.key && row.dataset.key !== cursorThread()?.id) {
      const th = index.of.get(row.dataset.key);
      if (th) { cursorMsg = th.items[th.items.length - 1].msg.id; paintMarks(); }
    }
  });
  // swipe to triage (touch.ts): the command runs on the swiped row alone
  bindSwipe(rowsBox, ctx, (key, id) => {
    const th = index.of.get(key);
    if (!th) return;
    onRow(th, null, () => { ctx.commands.run(id); });
  }, () => overlayOpen() || importing);
  // Grow the window while fewer than AHEAD rows are left below the fold. Rows
  // are as tall as the viewer's density and preview lines make them: measured.
  const AHEAD = 10;
  function fill() {
    if (!drawn(rowsBox)) return;   // a hidden list has no height: it would draw every row
    let n = 0;
    while (limit < rows.length && n++ < 50 && rowsBox.scrollTop + rowsBox.clientHeight > rowsBox.scrollHeight - rowHeight(rowsBox) * AHEAD) grow();
  }
  rowsBox.addEventListener('scroll', fill, { passive: true });

  // Search as you type, with no pause: in the next frame, so letters typed
  // faster than a frame are one search. The timer is for a tab that runs no
  // frames. Typing on narrows the last results (search.ts narrows).
  let searchTimer = 0, searchFrame = 0;
  function runSearch() {
    clearTimeout(searchTimer);
    cancelAnimationFrame(searchFrame);
    const text = search.value.trim();
    if (text === queryText) return;
    const had = !!query;
    queryText = text;
    const q = text ? parseQuery(text) : null;
    query = q && q.terms.length ? q : null;
    renderList();
    if (had !== !!query) renderSide();
    paintHits();
  }
  function paintHits() { paintMatchNote(readHead.querySelector('.mv-subject-meta'), openedThread()?.items ?? null, query, bodyOf); }
  search.addEventListener('input', () => {
    clearTimeout(searchTimer);
    cancelAnimationFrame(searchFrame);
    searchFrame = requestAnimationFrame(runSearch);
    searchTimer = window.setTimeout(runSearch, 100);
  });
  search.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); runSearch(); rowsBox.focus(); }
    else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (search.value) { search.value = ''; runSearch(); } else search.blur();
    }
  });

  function select(next: Selection) {
    // picked with the mouse: the list takes the focus, so j / k / Enter work at once
    const byMouse = side.contains(document.activeElement) && !sideKeyFocus();
    clearPicks();
    sel = next;
    if (next.kind === 'folder' && folderById(next.id)?.role === 'inbox') splits.home();
    if (files.active()) showFiles(false);
    if (query) { search.value = ''; queryText = ''; query = null; }
    cursorMsg = '';
    setPane('list');
    renderSide();
    renderList();
    if (byMouse && rows.length && focusLost(document.activeElement)) focusRow();
  }

  /** Open the conversation a message is in, at that message (from Files). */
  function openAtMessage(id: string) {
    const th = index.of.get(id);
    if (!th) { ctx.toast(t('That message is no longer in this mailbox.')); return; }
    openThread(th);
    if (openMsg) reader.reveal(id);
  }

  // ─────────────────────────────────────────── follow-up nudges (nudges.ts)
  // Worked out once per change of the document, the zone or the day; the
  // header check is cached per message and source length.
  let nudgeCache: { hour: number; list: Nudge[] } | null = null;
  const robots = new Map<string, { n: number; v: boolean }>();
  function currentNudges(): Nudge[] {
    if (!nudgesOn()) return [];
    const now = Date.now();
    const hour = Math.floor(now / 3_600_000);           // recomputed at least hourly, so a new day is noticed
    if (nudgeCache && nudgeCache.hour === hour) return nudgeCache.list;
    const list = findNudges(index, {
      now, tz, me: myAddresses(store.doc, myAddress()?.addr ?? ''), dismissed: dismissedKeys(store.doc),
    }, (m) => {
      const hit = robots.get(m.id);
      if (hit && hit.n === m.raw.length) return hit.v;
      const v = automated(m);
      robots.set(m.id, { n: m.raw.length, v });
      return v;
    });
    // not one the person has already dealt with some other way: muted, snoozed,
    // with a reminder of its own, set aside for a reply, or from a sender
    // screened out or still waiting to be let in
    const muted = muteKeys(store.doc);
    const live = list.filter(({ thread: th }) => !threadMuted(th, muted) && !snoozedNow(th, now) && !remindOf(th) && !laterOf(th) && !splits.held(th));
    nudgeCache = { hour, list: live };
    return live;
  }

  function dismissNudge(th: Thread, n = nudgeOf.get(th.id)) {
    if (!n) return;
    // the cursor moves on from a row in the list; an open conversation stays open
    if (openedThread() !== th) stepPast(th);
    store.commit((doc) => addDismissal(doc, n.key), t('Dismiss nudge'));
    ctx.toast(t('Nudge dismissed.'), true);
  }

  // ───────────────────────────────────────────────────────────── reader
  /** what a context menu's row acts on, for the length of one run (mailctx.ts) */
  let aimed: { th: Thread; msg: ThreadMessage | null } | null = null;
  /** Run `fn` on one row's conversation, whatever is open or under the cursor. */
  const onRow = (th: Thread, msg: ThreadMessage | null, fn: () => void): void => {
    const was = aimed;
    aimed = { th, msg };
    try { fn(); } finally { aimed = was; }
  };
  const openedThread = (): Thread | null => (openMsg ? index.of.get(openMsg) ?? null : null);
  /** The conversation a right-click menu or a swipe is for; else the cursor's, while the list shows it. None while Files
   *  is in the list's place. A search or another split can leave the cursor on
   *  one the list no longer shows, and a key such as e must never act on mail
   *  nobody can see. */
  const cursorThread = (): Thread | null => {
    if (aimed) return aimed.th;
    if (files.active()) return null;
    const th = cursorMsg ? index.of.get(cursorMsg) : undefined;
    return th && rows.includes(th) ? th : null;
  };
  /** The conversation whose row has keyboard focus, if one has. */
  const focusedRowThread = (): Thread | null => {
    const a = document.activeElement as HTMLElement | null;
    const key = a && rowsBox.contains(a) ? a.closest<HTMLElement>('.mv-row')?.dataset.key : undefined;
    return key ? index.of.get(key) ?? null : null;
  };
  /** what the selection bar's own buttons act on, for the length of one press */
  let fromBar: Thread[] | null = null;
  /** The picked conversations, in list order. */
  const pickedThreads = (): Thread[] => rows.filter((th) => picked.has(th.id));
  /** What an action acts on (the rule is at the top of this file). */
  function targets(): Thread[] {
    if (aimed) return [aimed.th];
    if (fromBar) return fromBar;
    const open = openedThread();
    if (open) return [open];
    if (picked.size) return pickedThreads();
    const th = cursorThread();
    return th ? [th] : [];
  }
  /** For what can only be done to ONE conversation (a reply, a note): that one,
   *  and nothing while several are picked, never the one under the cursor. */
  const target = (): Thread | null => { const ths = targets(); return ths.length === 1 ? ths[0] : null; };

  function tool(ico: string, tip: string, run: (b: HTMLButtonElement) => void, label = ''): HTMLButtonElement {
    const b: HTMLButtonElement = iconButton(ico, tip, () => run(b), label);
    return b;
  }

  /** the command a button runs: its tooltip and its keyboard tip read it (tips.ts) */
  const cmd = <T extends HTMLElement>(b: T, id: string): T => { b.dataset.cmd = id; return b; };

  function buildToolbar() {
    const back = tool('back', t('Back to the list'), () => closeThread());
    back.classList.add('mv-narrow-only');
    const labelBtn = tool('tag', t('Label…'), (b) => labelMenu(b));
    const unreadBtn = cmd(tool('mail', t('Mark unread (u)'), () => markUnread()), 'mail.unread');
    // a phone has room for seven: these four are in More there (`folded`)
    const spamBtn = cmd(tool('spam', t('Report spam (!)'), () => muteUi.spam()), 'mail.spam');
    for (const b of [labelBtn, unreadBtn, spamBtn, people.button]) b.classList.add('mv-tool-fold');
    const folded = (b: HTMLElement) => getComputedStyle(b).display === 'none';
    const g1 = el('div', 'mv-tool-group');
    g1.append(
      cmd(tool('archive', t('Archive (e)'), () => archive()), 'mail.archive'),
      cmd(tool('trash', t('Delete (#)'), () => remove()), 'mail.delete'),
      spamBtn,
      tool('folder', t('Move to…'), (b) => moveMenu(b)),
      labelBtn,
    );
    const g2 = el('div', 'mv-tool-group');
    const starBtn = tool('star', t('Star (s)'), () => star());
    starBtn.classList.add('mv-tool-star');
    cmd(starBtn, 'mail.star');
    g2.append(starBtn, unreadBtn,
      cmd(tool('clock', t('Snooze (h)'), () => ctx.commands.run('mail.snooze')), 'mail.snooze'));
    const g3 = el('div', 'mv-tool-group mv-tool-reply');
    g3.append(
      cmd(tool('reply', t('Reply (r)'), () => actOnFocused('reply')), 'mail.reply'),
      cmd(tool('replyall', t('Reply all (a)'), () => actOnFocused('replyAll')), 'mail.reply-all'),
      cmd(tool('forward', t('Forward (f)'), () => actOnFocused('forward')), 'mail.forward'),
    );
    const more = tool('more', t('More'), (b) => openMenu(b, [
      ...(folded(labelBtn) ? [{ label: t('Label…'), icon: 'tag', run: () => labelMenu(b) }] : []),
      ...(folded(unreadBtn) ? [{ label: t('Mark unread'), icon: 'mail', run: () => markUnread() }] : []),
      ...(folded(people.button) ? [{ label: people.button.getAttribute('aria-label') ?? people.button.title, icon: 'person', run: () => people.toggle() }] : []),
      { label: t('Remind me if no reply (b)'), icon: 'bell', run: () => ctx.commands.run('mail.remind') },
      { label: t('Reply later (l)'), icon: 'later', run: () => ctx.commands.run('mail.later') },
      { label: t('Export .eml'), icon: 'download', tip: t('Save the message exactly as it was received'), run: () => actOnFocused('export') },
      { label: t('Show source'), icon: 'code', run: () => actOnFocused('source') },
      { label: t('Move sender to…'), icon: 'screen', tip: t('Choose the split their mail goes to, or screen them out'), run: () => { const th = target(); if (th) splits.senderMenu(b, th); } },
      ...(target() ? notes.menu(target()!) : []),
      ...muteUi.menu(),
      ...handoverItems(),
    ]));
    const spacer = el('div', 'mv-tool-space');
    toolbar.replaceChildren(back, g1, g2, g3, spacer, people.button, more);

    // The bar's buttons act on the picked ones, whatever is open: they stand
    // beside the count.
    const onPicks = (fn: () => void) => () => {
      const ths = pickedThreads();
      if (!ths.length) return;
      fromBar = ths;
      try { fn(); } finally { fromBar = null; }
    };
    const run = (id: string) => onPicks(() => { ctx.commands.run(id); });
    const pickTool = (ico: string, tip: string, fn: (b: HTMLButtonElement) => void): HTMLButtonElement => tool(ico, tip, (b) => onPicks(() => fn(b))());
    pickBar.replaceChildren(
      tool('close', t('Clear the selection (Esc)'), () => { clearPicks(); focusRow(); }), pickCount, el('span', 'mv-tool-space'),
      cmd(pickTool('archive', t('Archive (e)'), () => archive()), 'mail.archive'),
      cmd(pickTool('trash', t('Delete (#)'), () => remove()), 'mail.delete'),
      pickTool('folder', t('Move to…'), (b) => moveMenu(b)),
      pickTool('tag', t('Label…'), (b) => labelMenu(b)),
      tool('more', t('More'), (b) => openMenu(b, [
        { label: t('Mark as read (I)'), icon: 'check', run: run('mail.read') },
        { label: t('Mark as unread (u)'), icon: 'mail', run: run('mail.unread') },
        { label: t('Star or unstar (s)'), icon: 'star', run: run('mail.star') },
        { label: t('Snooze (h)'), icon: 'clock', run: run('mail.snooze') },
        { label: t('Reply later (l)'), icon: 'later', run: run('mail.later') },
        { label: currentFolder()?.role === 'spam' ? t('Not spam (!)') : t('Report spam (!)'), icon: 'spam', run: run('mail.spam') },
        { label: picked.size === rows.length ? t('Select none (*)') : t('Select all {n} in this list (*)', { n: count(rows.length) }), icon: 'check', run: () => pickAll() },
      ])),
    );

    replyBar.replaceChildren(
      cmd(tool('reply', t('Reply (r)'), () => actOnFocused('reply'), t('Reply')), 'mail.reply'),
      cmd(tool('replyall', t('Reply all (a)'), () => actOnFocused('replyAll'), t('Reply all')), 'mail.reply-all'),
      cmd(tool('forward', t('Forward (f)'), () => actOnFocused('forward'), t('Forward')), 'mail.forward'),
    );
    emptyRead.replaceChildren(icon('mail', 40), el('p', '', t('Select a conversation to read it')));
  }

  function renderReader() {
    const th = openedThread();
    const has = !!th;
    toolbar.hidden = !has;
    scroller.hidden = !has;
    emptyRead.hidden = has;
    people.show(th);
    if (!th) { reader.show('', []); readPane.removeAttribute('aria-labelledby'); readPane.setAttribute('aria-label', t('Reader')); return; }
    const subject = el('h1', 'mv-subject', th.items[0].msg.sum.subject || t('(no subject)'));
    subject.id = 'mv-subject';
    readPane.removeAttribute('aria-label');
    readPane.setAttribute('aria-labelledby', subject.id);
    const meta = el('div', 'mv-subject-meta');
    const ids = new Set<string>();
    for (const it of th.items) for (const l of it.msg.labels) ids.add(l);
    for (const l of store.doc.labels) {
      if (!ids.has(l.id)) continue;
      const chip = el('button', 'mv-chip mv-chip-x', l.name);
      chip.type = 'button';
      chip.style.setProperty('--c', hex(l.color) || 'var(--muted)');
      chip.title = t('Remove the label {name}', { name: l.name });
      chip.append(icon('close', 11));
      chip.addEventListener('click', () => setLabel([th], l.id, false));
      meta.append(chip);
    }
    if (threadMuted(th, muteKeys(store.doc))) meta.append(el('span', 'mv-pill mv-pill-muted', t('Muted')));
    if (th.items.length > 1) meta.append(el('span', 'mv-subject-n', t('{n} messages', { n: count(th.items.length) })));
    paintMatchNote(meta, th.items, query, bodyOf);
    readHead.replaceChildren(subject, meta);
    notes.head(th, subject, meta);
    toolbar.querySelector('.mv-tool-star')?.setAttribute('aria-pressed', String(threadStarred(th)));
    reader.show(th.id, th.items);
  }

  function openThread(th: Thread) {
    const last = th.items[th.items.length - 1].msg;
    // A lone draft opens where it can be finished.
    if (th.items.length === 1 && last.flags.draft) {
      cursorMsg = last.id;
      paintMarks();
      openComposer(ctx, editDraft(parse(last), last));
      return;
    }
    cursorMsg = openMsg = last.id;
    setPane('reader');
    renderReader();
    paintMarks();
    // on a phone the list is put away: focus goes to the conversation, not to nothing
    if (focusLost(document.activeElement)) { readPane.tabIndex = -1; readPane.focus({ preventScroll: true }); }
    prefetch(1);
    // Opening is reading. After the reader has drawn, so what was unread is
    // still shown open.
    const unread = th.items.filter((it) => !it.msg.flags.seen && !it.msg.flags.draft).map((it) => it.msg.id);
    if (unread.length) setFlags(unread, { seen: true }, t('Mark read'));
    snoozing.opened(th);
  }

  function closeThread() {
    const back = readPane.contains(document.activeElement) || focusLost(document.activeElement);
    openMsg = '';
    setPane('list');
    renderReader();
    paintMarks();
    if (back) focusRow();
  }

  // ───────────────────────────────────────────────────────────── actions
  function eachMessage(doc: MailDoc, ids: Set<string>, fn: (m: StoredMessage, f: Folder) => void) {
    for (const f of doc.folders) for (const m of f.messages) if (ids.has(m.id)) fn(m, f);
  }

  function setFlags(ids: string[], flags: { seen?: boolean; star?: boolean }, label: string) {
    const set = new Set(ids);
    commitWith({ touched: ids }, () => store.commit((doc) => eachMessage(doc, set, (m) => { Object.assign(m.flags, flags); }), label));
  }

  function toggleStar(th: Thread) { star([th]); }
  /** Star what has no star; when all of them have one, take it off all. */
  function star(ths = targets()) {
    if (!ths.length) return;
    const on = !ths.every(threadStarred);
    if (!on) setFlags(ths.flatMap((th) => th.items.filter((it) => it.msg.flags.star).map((it) => it.msg.id)), { star: false }, t('Remove star'));
    else setFlags(ths.filter((th) => !threadStarred(th)).map((th) => th.items[th.items.length - 1].msg.id), { star: true }, t('Add star'));
    announce(on ? said.starred() : said.unstarred());
  }

  const unreadOf = (th: Thread): string[] => th.items.filter((it) => !it.msg.flags.seen && !it.msg.flags.draft).map((it) => it.msg.id);
  function markRead() {
    const ids = targets().flatMap(unreadOf);
    if (!ids.length) return;
    setFlags(ids, { seen: true }, t('Mark read'));
    announce(t('Marked as read'));
  }

  function markUnread() {
    const ths = targets();
    const last = (th: Thread) => th.items.filter((it) => !it.msg.flags.draft).at(-1)?.msg;
    const ids = ths.map(last).filter((m) => m && (ths.length === 1 || m.flags.seen)).map((m) => m!.id);
    if (!ids.length) return;
    const open = openedThread();
    if (open && ths.includes(open)) { openMsg = ''; setPane('list'); }
    setFlags(ids, { seen: false }, t('Mark unread'));
    announce(said.unread());
  }

  /** Read or unread, whichever it is not: a swipe's choice (touch.ts). */
  function toggleRead() {
    const th = target();
    if (!th) return;
    const unread = unreadOf(th);
    if (unread.length) setFlags(unread, { seen: true }, t('Mark read'));
    else markUnread();
  }

  /** The messages Archive and Move act on: those in the folder being looked at, or all that are not sent or drafts. */
  function movable(th: Thread): ThreadMessage[] {
    const f = currentFolder();
    if (f) { const here = th.items.filter((it) => it.folder.id === f.id); if (here.length) return here; }
    const rest = th.items.filter((it) => it.folder.role !== 'sent' && it.folder.role !== 'drafts');
    return rest.length ? rest : th.items;
  }

  /**
   * Leave the conversation that is about to go, with the cursor on the next
   * one. If it was open, the next one opens in its place, drawn now, before
   * the commit; what that opening reads is returned, for the caller to mark
   * read IN THE SAME COMMIT, so one undo takes back the one thing done.
   */
  function stepPast(th: Thread): string[] {
    const i = rowAt.get(th.id);
    // from Files there is no next: the rows are of a list that is not shown
    const next = i === undefined || files.active() ? undefined : rows[i + 1] ?? rows[i - 1];
    const last = next?.items[next.items.length - 1].msg;
    // a menu aimed at another row leaves the cursor where it was, also when a
    // dialog it opened answers later: then th is neither open nor the cursor's
    const cur = cursorMsg ? index.of.get(cursorMsg) : undefined;
    if (!cur || cur === th || (!aimed && openedThread() === th)) cursorMsg = last ? last.id : '';
    if (openedThread() !== th) return [];
    if (!next || !last || (next.items.length === 1 && last.flags.draft)) { openMsg = ''; setPane('list'); return []; }
    openMsg = last.id;
    renderReader();
    prefetch(1);
    return next.items.filter((it) => !it.msg.flags.seen && !it.msg.flags.draft).map((it) => it.msg.id);
  }
  /** stepPast for all that an action takes away. Several: the cursor goes to
   *  the next one that stays, and nothing opens in place of an open one. What
   *  has been dealt with is no longer picked, also where the row stays (a search). */
  function leaveRows(ths: Thread[]): string[] {
    for (const th of ths) picked.delete(th.id);
    if (ths.length === 1) return stepPast(ths[0]);
    const going = new Set(ths);
    const cur = cursorMsg ? index.of.get(cursorMsg) : undefined;
    if (!cur || going.has(cur)) {
      const at = (cur && rowAt.get(cur.id)) ?? Math.min(...ths.map((th) => rowAt.get(th.id) ?? rows.length));
      const next = rows.slice(at).find((th) => !going.has(th)) ?? rows.slice(0, at).reverse().find((th) => !going.has(th));
      cursorMsg = next ? next.items[next.items.length - 1].msg.id : '';
    }
    const open = openedThread();
    if (open && going.has(open)) { openMsg = ''; setPane('list'); }
    return [];
  }
  /** leaveRows for a change made elsewhere (snooze, mute, the splits), whose
   *  commit follows at once: what opened in its place is read in that commit */
  function passBy(ths: Thread | Thread[]): void {
    const ids = leaveRows(Array.isArray(ths) ? ths : [ths]);
    if (ids.length) store.alsoNext((doc) => markSeen(doc, ids));
  }
  const markSeen = (doc: MailDoc, ids: string[]) => { if (ids.length) eachMessage(doc, new Set(ids), (m) => { m.flags.seen = true; }); };

  /** Parse, in idle time, the conversation `ahead` rows past the cursor (and
   *  the cursor's own), so opening it does not wait for the MIME parser. */
  function prefetch(ahead: number) {
    const cur = cursorThread();
    const i = cur ? rowAt.get(cur.id) : undefined;
    if (i === undefined) return;
    const want = [rows[i], rows[i + ahead]].filter((x): x is Thread => !!x);
    idle(() => {
      for (const th of want) {
        for (const it of th.items) {
          if (it === th.items[th.items.length - 1] || (!it.msg.flags.seen && !it.msg.flags.draft)) {
            if (index.of.get(it.msg.id) === th) parse(it.msg);
          }
        }
      }
    });
  }

  /** `done`: the toast, told how many conversations were moved. `also`: what
   *  else is in the same change, and the messages of others it touches. */
  function moveTo(ths: Thread[], items: ThreadMessage[], role: FolderRole | null, folderId: string, label: string, done: (n: number) => string,
    also?: (doc: MailDoc) => void, touches: Thread[] = []) {
    const ids = new Set(items.filter((it) => (role ? it.folder.role !== role : it.folder.id !== folderId)).map((it) => it.msg.id));
    if (!ids.size) return;
    const going = ths.filter((th) => th.items.some((it) => ids.has(it.msg.id)));
    const seen = leaveRows([...going, ...touches]);
    const all = new Set(going.flatMap((th) => th.items.map((it) => it.msg.id)));
    commitWith({ touched: [...ids, ...seen, ...touches.map((th) => th.items[0].msg.id)], move: { ids, role, folderId } }, () => store.commit((doc) => {
      let dest = role ? doc.folders.find((f) => f.role === role) : doc.folders.find((f) => f.id === folderId);
      if (!dest) {
        if (!role) throw new Error('bento/mail: the folder is gone');
        let id = `f-${role}`;
        while (doc.folders.some((f) => f.id === id)) id = uid('f');
        dest = { id, name: role[0].toUpperCase() + role.slice(1), role, messages: [] };
        doc.folders.push(dest);
      }
      const moved: StoredMessage[] = [];
      for (const f of doc.folders) {
        if (f === dest || !f.messages.some((m) => ids.has(m.id))) continue;
        const keep: StoredMessage[] = [];
        for (const m of f.messages) (ids.has(m.id) ? moved : keep).push(m);
        f.messages = keep;
      }
      dest.messages.push(...moved);
      markSeen(doc, seen);
      onMove(doc, all, dest.role);
      also?.(doc);
    }, label));
    ctx.toast(done(going.length + touches.length), true);
  }

  const archivedText = (n: number): string => (n === 1 ? t('Archived 1 conversation.') : t('Archived {n} conversations.', { n: count(n) }));

  function archive() {
    const ths = targets();
    if (ths.length > 1) { archiveAll(ths); return; }
    const th = ths[0];
    if (!th) return;
    // A follow-up with nothing in the inbox (mail I sent): done with it is dismissing it, never moving Sent mail.
    // Asked of the whole mailbox: a search does not mark its rows as nudged.
    const n = currentNudges().find((x) => x.thread === th);
    const done = n ? (doc: MailDoc) => addDismissal(doc, n.key) : undefined;
    if (snoozing.archiveBack(th, done)) return;
    if (n && !th.items.some((it) => it.folder.role === 'inbox')) { dismissNudge(th, n); return; }
    // Archiving a conversation I am waiting on is being done with it: the nudge goes too, in the same undo step,
    // or the row would stay at the top of the inbox looking unarchived.
    moveTo([th], movable(th), 'archive', '', t('Archive'), archivedText, n?.kind === 'sent' ? done : undefined);
  }

  /** archive() for several, by the same rules for each, as one change. */
  function archiveAll(ths: Thread[]) {
    const nudges = new Map(currentNudges().map((n) => [n.thread, n] as const));
    const inInbox = (th: Thread) => th.items.some((it) => it.folder.role === 'inbox');
    // these only lose their mark: what brought them to the inbox is Sent mail
    const marked = ths.filter((th) => !inInbox(th) && (snoozing.onlyBack(th) || nudges.has(th)));
    const back = new Set(marked.filter(snoozing.onlyBack).flatMap((th) => th.items.map((it) => it.msg.id)));
    const keys = ths.map((th) => nudges.get(th)).filter((n) => n && (n.kind === 'sent' || marked.includes(n.thread))).map((n) => n!.key);
    const also = (doc: MailDoc) => { if (back.size) setField(doc, back, 'back', null); for (const k of keys) addDismissal(doc, k); };
    const items = ths.filter((th) => !marked.includes(th)).flatMap(movable);
    if (items.some((it) => it.folder.role !== 'archive')) { moveTo(ths.filter((th) => !marked.includes(th)), items, 'archive', '', t('Archive'), archivedText, also, marked); return; }
    if (!marked.length) return;
    leaveRows(marked);
    store.commit(also, t('Archive'));
    ctx.toast(archivedText(marked.length), true);
  }

  function remove() {
    const ths = targets();
    if (!ths.length) return;
    // for good only when ALL are in Trash already: of a mix, the others go there
    const live = ths.filter((th) => !th.items.every((it) => it.folder.role === 'trash'));
    if (live.length) {
      moveTo(live, live.flatMap((th) => th.items), 'trash', '', t('Delete'),
        (n) => (n === 1 ? t('Moved to Trash.') : t('Moved {n} conversations to Trash.', { n: count(n) })));
      return;
    }
    const ids = new Set(ths.flatMap((th) => th.items.map((it) => it.msg.id)));
    confirmDialog(
      t('Delete for good?'),
      ids.size === 1 ? t('This message will be removed from the file.') : t('These {n} messages will be removed from the file.', { n: count(ids.size) }),
      t('Delete for good'),
      () => {
        const seen = leaveRows(ths);
        store.commit((doc) => {
          for (const f of doc.folders) if (f.messages.some((m) => ids.has(m.id))) f.messages = f.messages.filter((m) => !ids.has(m.id));
          markSeen(doc, seen);
        }, t('Delete for good'));
        announce(said.deleted(ids.size));
      }, true);
  }

  function moveMenu(anchor: HTMLElement) {
    const ths = targets();
    if (ths.length) openMenu(anchor, moveChoices(ths), t('Move to'));
  }

  const movedText = (name: string) => (n: number): string => (n === 1 ? t('Moved to {folder}.', { folder: name })
    : t('Moved {n} conversations to {folder}.', { n: count(n), folder: name }));

  function moveChoices(ths: Thread[]): MenuItem[] {
    const items = ths.flatMap(movable);
    const from = new Set(items.map((it) => it.folder.id));
    const menu: MenuItem[] = orderedFolders()
      .filter((f) => !(from.size === 1 && from.has(f.id)) && f.role !== 'drafts')
      .map((f) => ({
        label: folderName(f), icon: f.role ? ROLE_ICON[f.role] : 'folder',
        run: () => moveTo(ths, items, null, f.id, t('Move'), movedText(folderName(f))),
      }));
    menu.push({ label: t('New folder…'), icon: 'plus', run: () => folderDialog(ths, items) });
    return menu;
  }

  function folderDialog(ths: Thread[], items: ThreadMessage[]) {
    const name = el('input', 'mv-input');
    name.type = 'text';
    name.maxLength = 60;
    name.placeholder = t('Folder name');
    name.setAttribute('aria-label', t('Folder name'));
    const err = el('div', 'mv-field-err');
    const save = (): void | false => {
      const n = name.value.trim();
      if (!n) { err.textContent = t('Give the folder a name.'); name.focus(); return false; }
      if (store.doc.folders.some((f) => folderName(f).toLowerCase() === n.toLowerCase())) { err.textContent = t('There is already a folder with that name.'); name.focus(); return false; }
      const ids = new Set(items.map((it) => it.msg.id));
      const seen = leaveRows(ths);
      // creating the folder and filing into it is one thing the person did
      store.commit((doc) => {
        let id = uid('f');
        while (doc.folders.some((f) => f.id === id)) id = uid('f');
        const dest: Folder = { id, name: n, messages: [] };
        for (const f of doc.folders) {
          if (!f.messages.some((m) => ids.has(m.id))) continue;
          const keep: StoredMessage[] = [];
          for (const m of f.messages) (ids.has(m.id) ? dest.messages : keep).push(m);
          f.messages = keep;
        }
        doc.folders.push(dest);
        markSeen(doc, seen);
        onMove(doc, new Set(ths.flatMap((th) => th.items.map((it) => it.msg.id))), undefined);
      }, t('Move'));
      ctx.toast(movedText(n)(ths.length), true);
    };
    const dlg = openDialog({ title: t('New folder'), body: [name, err], actions: [{ label: t('Create and move'), kind: 'primary', run: save }] });
    name.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); if (save() !== false) dlg.close(); } });
  }

  function setLabel(ths: Thread[], labelId: string, on: boolean) {
    const ids = new Set(ths.flatMap((th) => th.items.map((it) => it.msg.id)));
    commitWith({ touched: [...ids] }, () => store.commit((doc) => eachMessage(doc, ids, (m) => {
      const has = m.labels.includes(labelId);
      if (on && !has) m.labels.push(labelId);
      else if (!on && has) m.labels = m.labels.filter((x) => x !== labelId);
    }), on ? t('Add label') : t('Remove label')));
    const name = store.doc.labels.find((l) => l.id === labelId)?.name ?? '';
    announce(on ? said.labelled(name) : said.unlabelled(name));
  }

  function labelMenu(anchor: HTMLElement) {
    const ths = targets();
    if (ths.length) openMenu(anchor, labelChoices(ths), t('Label'));
  }

  function labelChoices(ths: Thread[]): MenuItem[] {
    const menu: MenuItem[] = store.doc.labels.map((l) => {
      const on = ths.every((th) => th.items.every((it) => it.msg.labels.includes(l.id)));
      return { label: l.name, dot: hex(l.color) || '#6F7785', checked: on, run: () => setLabel(ths, l.id, !on) };
    });
    menu.push({ label: t('New label…'), icon: 'plus', run: () => labelDialog(null) });
    return menu;
  }

  function exportEml(m: StoredMessage) {
    // byte for byte what was received
    const out = exportOut(ctx, { raw: m.raw, name: m.sum.subject, decoded: decoded(parseMessage(m.raw)) }, 'message');
    if (out) download(binaryToBytes(out.raw), `${safeName(out.name, t('message'))}.eml`, 'message/rfc822');
  }

  function messageAction(what: MessageAction, item: ThreadMessage) {
    const { msg } = item;
    const me = myAddress()?.addr ?? '';
    if (what === 'reply' || what === 'replyAll') openComposer(ctx, replyDraft(parse(msg), msg, what === 'replyAll', me, tz));
    else if (what === 'forward') openComposer(ctx, forwardDraft(parse(msg), msg, tz));
    else if (what === 'edit') openComposer(ctx, editDraft(parse(msg), msg));
    else if (what === 'export') exportEml(msg);
    else if (what === 'source') showSource(msg, () => exportEml(msg));
    else if (what === 'star') setFlags([msg.id], { star: !msg.flags.star }, msg.flags.star ? t('Remove star') : t('Add star'));
  }

  function actOnFocused(what: MessageAction) {
    let item = aimed ? aimed.msg ?? (aimed.th === openedThread() ? reader.focused() : aimed.th.items[aimed.th.items.length - 1]) : null;
    if (!item) item = openedThread() ? reader.focused() : null;
    if (!item) { const th = target(); item = th ? th.items[th.items.length - 1] : null; }
    if (item) messageAction(item.msg.flags.draft && what === 'reply' ? 'edit' : what, item);
  }

  // ───────────────────────────────────────────────────────────── import
  const progress = el('div', 'mv-progress');
  progress.hidden = true;
  progress.setAttribute('role', 'status');
  const progressText = el('span', 'mv-progress-text');
  const progressBar = el('div', 'mv-progress-bar');
  const progressFill = el('div', 'mv-progress-fill');
  progressBar.append(progressFill);
  let cancelImport = false;
  progress.append(progressText, progressBar, textButton(t('Cancel'), () => { cancelImport = true; }, 'mv-progress-cancel'));
  view.append(progress);

  async function importFiles(files: File[]) {
    if (importing) { ctx.toast(t('An import is already running.')); return; }
    importing = true;
    cancelImport = false;
    // synced mail is not in the file (remote.ts), so having it is not having it here
    const known = knownKeys(withoutRemote(store.doc));
    const taken = new Set<string>();
    for (const f of store.doc.folders) for (const m of f.messages) taken.add(m.id);
    progressText.textContent = t('Reading…');
    progressFill.style.width = '0%';
    progress.hidden = false;
    try {
      // what the file can still hold and save (capacity.ts): the import keeps the newest that fit
      const fit = { base: docCost(store.doc, sharedCosts), password: isBodySealed(), limit: limitInForce() };
      const res = await readMailFiles(files, known, taken, {
        progress(done, total) {
          progressText.textContent = total > 0
            ? t('Reading {done} of about {total}', { done: count(done), total: count(Math.max(done, total)) })
            : t('Reading…');
          progressFill.style.width = total > 0 ? `${Math.min(100, Math.round((done / total) * 100))}%` : '0%';
        },
        cancelled: () => cancelImport,
      }, undefined, fit);
      if (res.cancelled) { ctx.toast(t('Import cancelled. Nothing was added.')); return; }
      // a Google Takeout export says what it holds and is added only on Import (takeout-ui.ts);
      // the reading is over, so its progress (and its Cancel) goes before the question
      const lo: LeftOut = { kept: res.added.length, forRoom: res.leftOut, rejected: res.rejected };
      if (res.takeout || res.leftOut) progress.hidden = true;
      if (res.leftOut && !res.added.length) {
        // nothing fits: say so, add nothing
        await sayTooFull(lo);
        return;
      }
      if (res.takeout && !(await askTakeout(res.takeout, res.skipped, res.added.length - res.takeout.messages, lo))) {
        ctx.toast(t('Import cancelled. Nothing was added.'));
        return;
      }
      if (!res.takeout && res.leftOut && !(await askFit(lo))) {
        ctx.toast(t('Import cancelled. Nothing was added.'));
        return;
      }
      let routed = { muted: 0, blocked: 0 };
      if (res.added.length) {
        // one commit: one undo takes the whole import back
        // blocked senders and muted conversations first (mute.ts), then
        // the file's rules label and file new mail as it arrives (rules.ts), except
        // where Gmail already did: an export's own folders are the person's answer
        store.commit((doc) => {
          const cls = classifier(doc, { me: myAddress()?.addr ?? '', tz });
          const r = routed = route(doc, res.added);
          placeImport(doc, res, (m, inbox) => cls.message(m, inbox), (m, f) => overrule(r, m, f));
        }, res.takeout ? t('Import from Gmail') : t('Import'));
      }
      const said: string[] = [];
      if (res.added.length || res.skipped) {
        said.push(res.skipped
          ? t('Imported {n}, skipped {m} already here', { n: count(res.added.length), m: count(res.skipped) })
          : t('Imported {n}', { n: count(res.added.length) }));
      }
      if (routed.muted) said.push(t('{n} to muted conversations, kept out of the inbox', { n: count(routed.muted) }));
      if (routed.blocked) said.push(t('{n} from blocked senders, filed in Spam', { n: count(routed.blocked) }));
      if (res.notMail.length === 1) said.push(t('{name} is not a mail file', { name: res.notMail[0] }));
      else if (res.notMail.length > 1) said.push(t('{n} files are not mail files', { n: count(res.notMail.length) }));
      if (res.calendars) said.push(t('Open the calendar to import .ics'));
      if (res.rejected && !res.takeout && !res.leftOut) said.push(t('{n} messages were too large or malformed and were skipped', { n: count(res.rejected) }));
      if (res.added.length) {
        const near = nearlyFullText(store.doc, isBodySealed(), t);
        if (near) ctx.chrome.alert(near);
      }
      if (said.length) ctx.toast(said.join(' · '));
    } catch (e) {
      console.warn('bento/mail: import failed', e);
      ctx.toast(t('The import did not finish. Nothing was added.'));
    } finally {
      importing = false;
      progress.hidden = true;
    }
  }

  // dropping files anywhere on the view imports them
  const hasFiles = (e: DragEvent) => !!e.dataTransfer && Array.from(e.dataTransfer.types).includes('Files');
  let dragDepth = 0;
  view.addEventListener('dragenter', (e) => { if (hasFiles(e)) { dragDepth++; view.classList.add('mv-dropping'); } });
  view.addEventListener('dragleave', () => { if (dragDepth > 0 && --dragDepth === 0) view.classList.remove('mv-dropping'); });
  view.addEventListener('dragover', (e) => { if (hasFiles(e)) { e.preventDefault(); e.dataTransfer!.dropEffect = 'copy'; } });
  view.addEventListener('drop', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth = 0;
    view.classList.remove('mv-dropping');
    const files = Array.from(e.dataTransfer!.files);
    if (files.length) void importFiles(files);
  });
  const dropHint = el('div', 'mv-drop');
  dropHint.append(icon('import', 28), el('span', '', t('Drop .eml or .mbox files to import them')));
  view.append(dropHint);

  // ────────────────────────────────────────────────────────── the cursor
  function moveCursor(by: number) {
    if (!rows.length || files.active()) return;
    const cur = cursorThread();
    let i = cur ? rowAt.get(cur.id) ?? -1 : -1;
    i = i < 0 ? (by > 0 ? 0 : rows.length - 1) : Math.max(0, Math.min(rows.length - 1, i + by));
    while (i >= limit) grow();
    const th = rows[i];
    cursorMsg = th.items[th.items.length - 1].msg.id;
    paintMarks();
    // from a split's tab too: j / k go into the list the tab opened, and Enter opens the row
    const from = document.activeElement;
    if (rowsBox.contains(from) || splits.strip.contains(from) || focusLost(from)) focusRow();
    revealCursor();
  }

  function revealCursor() {
    const th = cursorThread();
    if (!th) return;
    const esc = typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(th.id) : th.id.replace(/["\\]/g, '\\$&');
    rowsBox.querySelector(`.mv-row[data-key="${esc}"]`)?.scrollIntoView({ block: 'nearest' });
    prefetch(0);
  }

  // ─────────────────────────────────────────────────────────── refresh
  /** `fresh`: another document, not a change to this one: drawn at once, since
   *  the old mail collapsing out would push the new list down for a moment */
  function refresh(h: Hint | null = null, fresh = false) {
    const hadFocus = view.contains(document.activeElement);
    tz = ctx.viewerTz();
    nudgeCache = null;
    lastSearch = null;
    notes.reset();
    // conversations joined by hand (mail-notes.ts): a move is patched only
    // when there are none, since moveInThreads knows only the references
    const joins = notes.joins(store.doc);
    let fast = false;
    if (h && !h.move) fast = true;
    else if (h?.move && !joins.length) {
      const { role, folderId, ids } = h.move;
      const dest = role ? store.doc.folders.find((f) => f.role === role) : folderById(folderId);
      fast = !!dest && moveInThreads(index, dest, ids);
      // who is "someone you know" leaves out Trash and Spam
      if (fast && isApart(dest!)) senders = null;
    }
    if (!fast) {
      senders = null;
      index = buildThreads(store.doc.folders, joins);
    }
    // the screener's verdicts are read from the document: worked out again
    splits.reset();
    if (sel.kind === 'folder' && !folderById(sel.id)) sel = { kind: 'folder', id: store.doc.folders.find((f) => f.role === 'inbox')?.id ?? store.doc.folders[0]?.id ?? '' };
    if (sel.kind === 'nudges' && !nudgesOn()) sel = { kind: 'folder', id: store.doc.folders.find((f) => f.role === 'inbox')?.id ?? store.doc.folders[0]?.id ?? '' };
    if (sel.kind === 'label' && !store.doc.labels.some((l) => l.id === sel.id)) sel = { kind: 'folder', id: store.doc.folders.find((f) => f.role === 'inbox')?.id ?? store.doc.folders[0]?.id ?? '' };
    if (sel.kind === 'list' && !splitList() && !sideLists().some((l) => l.id === sel.id && l.shown())) sel = { kind: 'folder', id: store.doc.folders.find((f) => f.role === 'inbox')?.id ?? store.doc.folders[0]?.id ?? '' };
    if (openMsg && !index.of.has(openMsg)) openMsg = '';
    if (cursorMsg && !index.of.has(cursorMsg)) cursorMsg = '';
    if (!openMsg && view.dataset.pane === 'reader') setPane('list');
    renderSide();
    if (fresh) renderList();
    else renderList(true, fast ? new Set(h!.touched.map((id) => index.of.get(id)?.id ?? '')) : null);
    renderReader();
    indexBodies();
    // what had focus went away with what it was on (an archived conversation's toolbar): back to the list
    if (hadFocus && !root.hidden && focusLost(document.activeElement)) focusRow();
    files.refresh();
  }

  store.on((_doc, why) => {
    if (why === 'saved') return;
    const h = why === 'commit' ? hint : null;
    hint = null;
    if (why === 'replace') { openMsg = ''; cursorMsg = ''; picked.clear(); parsed.clear(); bodies.clear(); bodiesRev++; }
    if (why !== 'commit') splits.forget();
    refresh(h, why === 'replace');
  });

  // Snooze, Remind me and Reply later (mail-snooze.ts): what is due comes back now and on a timer.
  const snoozing = mountSnooze({ ctx, index: () => index, targets, me: () => myAddress()?.addr ?? '', leave: (ths) => { if (currentFolder()?.role === 'inbox') passBy(ths); } });
  const answering = mountAnswer({ ctx, host: view, threads: () => index.threads, parse, reader: readerEnv, act: (what, item) => messageAction(what, item) });
  const muteUi = mountMuteUi({
    ctx, view, target, targets, stepPast: passBy,
    listRole: () => (query ? '' : sel.kind === 'muted' ? 'muted' : currentFolder()?.role ?? ''),
    openMuted: () => select({ kind: 'muted', id: '' }),
  });
  buildToolbar();
  refresh();
  snoozing.check();
  // sidebar lists that are not folders (sidelists.ts) repaint when they change
  onSideLists(() => {
    if (sel.kind === 'list' && !splitList() && !sideLists().some((l) => l.id === sel.id && l.shown())) { refresh(); return; }
    renderSide();
    if (sel.kind === 'list' && !splitList() && !query) renderList(true);
  });
  setSideListOpener((id) => { if (sideLists().some((l) => l.id === id && l.shown())) { ctx.show('mail'); select({ kind: 'list', id }); } });
  // Rows off screen are not laid out (content-visibility); each keeps the height
  // it last had. A new density or preview makes every one of those wrong, and
  // the list would jump as they scroll in: lay them all out once, for two
  // frames, which is when the browser notes their size again.
  let measuring = 0;
  function remeasure() {
    rowsBox.classList.add('mv-measure');
    const mine = ++measuring;
    requestAnimationFrame(() => requestAnimationFrame(() => { if (mine === measuring) rowsBox.classList.remove('mv-measure'); }));
  }
  // the viewer's layout: rows change height with it, so refill and keep the
  // cursor in view; and it may hide the open conversation
  mountLayout(view, listPane, { changed: () => { remeasure(); closeUnseen(); fill(); revealCursor(); } });

  // Keys are commands (commands.ts): the keyboard, the shortcut sheet and the
  // tooltips all read this list.
  const mail = (id: string, group: Command['group'], label: () => string, keys: string[], run: () => void): Command =>
    ({ id, group, label, keys, view: 'mail', run });
  ctx.commands.add(
    mail('mail.next', 'go', () => t('Next conversation'), ['j'], () => moveCursor(1)),
    mail('mail.prev', 'go', () => t('Previous conversation'), ['k'], () => moveCursor(-1)),
    // the focused row first: focus put on the list with nothing selected sits
    // on row 1 unselected, and Enter there selects and opens that row
    mail('mail.open', 'go', () => t('Open conversation'), ['Enter', 'o'], () => { const th = (aimed ? null : focusedRowThread()) ?? cursorThread(); if (th) openThread(th); }),
    mail('mail.search', 'go', () => t('Search'), ['/'], () => { setPane('list'); search.focus(); search.select(); }),
    // quotes.ts: the quoted history and signature folded behind "•••"
    mail('mail.trimmed', 'go', () => t('Show or hide trimmed content'), ['.'], () => { if (openedThread()) reader.toggleTrimmed(); }),
    mail('mail.archive', 'triage', () => t('Archive'), ['e'], () => archive()),
    mail('mail.delete', 'triage', () => t('Delete'), ['#'], () => remove()),
    mail('mail.star', 'triage', () => t('Star or unstar'), ['s'], () => star()),
    mail('mail.pick', 'triage', () => t('Select or unselect'), ['x'], () => { const th = cursorThread(); if (th) togglePick(th); }),
    mail('mail.pick-all', 'triage', () => t('Select all in this list, or none'), ['*'], () => pickAll()),
    mail('mail.read', 'triage', () => t('Mark as read'), ['I'], () => markRead()),
    mail('mail.unread', 'triage', () => t('Mark as unread'), ['u'], () => markUnread()),
    mail('mail.unsubscribe', 'triage', () => t('Unsubscribe from this list'), ['U'],
      () => { if (!(openedThread() && reader.unsubscribe())) ctx.toast(t('Open a message from a mailing list to unsubscribe.')); }),
    { id: 'mail.read-toggle', group: 'triage', label: () => t('Mark read or unread'), view: 'mail', run: () => toggleRead() },
    mail('mail.compose', 'write', () => t('New message'), ['c'], () => openComposer(ctx, { to: [], cc: [], subject: '', text: '' })),
    mail('mail.reply', 'write', () => t('Reply'), ['r'], () => actOnFocused('reply')),
    mail('mail.reply-all', 'write', () => t('Reply all'), ['a'], () => actOnFocused('replyAll')),
    mail('mail.forward', 'write', () => t('Forward'), ['f'], () => actOnFocused('forward')),
    ...snoozing.commands,
    ...splits.commands(),
    ...notes.commands(),
    mail('mail.files', 'go', () => t('Go to all files'), ['F'], () => { setPane('list'); select(sel); showFiles(true); renderSide(); }),
    { id: 'mail.files-save', group: 'triage', label: () => t('Save the file under the cursor'), keys: ['d'], view: 'mail',
      enabled: () => files.active(), run: () => { files.saveCursor(); } },
    { id: 'mail.save-search', group: 'go', label: () => t('Save this search'), view: 'mail',
      enabled: () => !!query, run: () => saveSearchDialog(ctx, queryText) },
    mail('mail.person', 'go', () => t('Show or hide who a conversation is with'), ['i'], () => people.toggle()),
    ...answering.commands,
    ...muteUi.commands(),
    { ...mail('mail.nudge-dismiss', 'triage', () => t('Dismiss follow-up nudge'), ['D'], () => { const th = target(); if (th) dismissNudge(th); }),
      enabled: () => { const th = target(); return !!th && nudgeOf.has(th.id); } },
    { id: 'file.import-mail', group: 'file', label: () => t('Import mail'), run: () => { ctx.show('mail'); fileInput.click(); } },
    { id: 'file.export-mbox', group: 'file', label: () => t('Export all mail'), run: () => exportMailbox() },
  );
  // Going somewhere from the palette, which gives focus back to where it was
  // opened: out of the search box, or the next j would be a search for "j".
  const toList = () => { if (document.activeElement === search) search.blur(); if (focusLost(document.activeElement)) focusRow(); };
  function goTo(next: Selection) { closeThread(); select(next); toList(); }
  function goSearch(text: string) { closeThread(); if (files.active()) select(sel); search.value = text; runSearch(); toList(); }

  // What can only be done to one conversation says so while several are picked:
  // acting on the cursor's row would touch one the person did not choose.
  for (const id of ['mail.reply', 'mail.reply-all', 'mail.forward', 'mail.mute', 'mail.note', 'mail.rename', 'mail.merge',
    'mail.nudge-dismiss', 'mail.screen-in', 'mail.screen-out']) {
    const c = ctx.commands.get(id)!;
    const several = () => targets().length > 1;
    ctx.commands.add({ ...c, enabled: () => several() || !c.enabled || c.enabled(),
      run: () => { if (several()) ctx.toast(t('This works on one conversation at a time. Esc clears the selection.')); else c.run(); } });
  }
  // g then i, s, t, d, a, l, f; [ and ] (goto.ts)
  ctx.commands.add(...mailGoCommands(ctx, {
    folders: orderedFolders, labels: () => store.doc.labels, folderName,
    folderIcon: (f) => (f.role ? ROLE_ICON[f.role] : 'folder'),
    showFolder: (id) => goTo({ kind: 'folder', id }),
    showLabel: (id) => goTo({ kind: 'label', id }),
    showSearch: goSearch,
    step: (by) => { moveCursor(by); const th = cursorThread(); if (th) openThread(th); },
  }));

  // ⌘K goes to any label or folder by name; the ones with a g key are above
  const keyed: FolderRole[] = ['inbox', 'sent', 'drafts', 'archive'];
  ctx.commands.addSource(() => [
    ...orderedFolders().filter((f) => !f.role || !keyed.includes(f.role)).map((f): Command => ({ id: `go.folder.${f.id}`, group: 'go',
      label: () => t('Go to {folder}', { folder: folderName(f) }), run: () => { ctx.show('mail'); goTo({ kind: 'folder', id: f.id }); } })),
    ...store.doc.labels.map((l): Command => ({ id: `go.label.${l.id}`, group: 'go',
      label: () => t('Go to label {label}', { label: l.name }), run: () => { ctx.show('mail'); goTo({ kind: 'label', id: l.id }); } })),
  ]);

  // Save as new mailbox and Print (handover-ui.ts)
  const handoverUi = mountHandover(ctx, {
    listed: () => rows, listName: () => (query ? queryText : listTitle.textContent ?? ''), searching: () => !!query,
    opened: () => openedThread(), visible: () => !root.hidden && !answering.isOpen(), subject: (th) => notes.subject(th),
  });
  function handoverItems(): MenuItem[] {
    const th = target();
    return th ? [
      { label: t('Save as new mailbox…'), icon: 'download', tip: t('This conversation as a mailbox file of its own'),
        run: () => handoverUi.open([th], notes.subject(th)) },
      { label: t('Print…'), icon: 'print', tip: t('Print conversation (⌘P)'), run: () => handoverUi.print(th) },
    ] : [];
  }
  const saveList = iconButton('download', t('Save these conversations as a new mailbox…'), () => handoverUi.openListed());
  saveList.classList.add('mh-save-list');
  // Enter on the focused button presses it, not the page's Enter (open the conversation)
  saveList.addEventListener('keydown', (e) => { if (e.key === 'Enter') e.stopPropagation(); });
  listHead.append(saveList);

  // Right-click, long-press and Shift+F10 menus (mailctx.ts).
  const unreadIds = (kind: 'folder' | 'label', id: string): string[] => {
    const out: string[] = [];
    for (const f of store.doc.folders) {
      if (kind === 'label' && isApart(f)) continue;
      if (kind === 'folder' && f.id !== id) continue;
      for (const m of f.messages) if (!m.flags.seen && !m.flags.draft && (kind === 'folder' || m.labels.includes(id))) out.push(m.id);
    }
    return out;
  };
  wireMailMenus({
    ctx, view, rowsBox, readPane, side,
    threadOf: (key) => index.of.get(key),
    cursorThread, openedThread, subject: (th) => notes.subject(th),
    focusedMessage: () => (openedThread() ? reader.focused() : null),
    on: onRow,
    setSeen(th, seen) {
      const ids = th.items.filter((it) => !it.msg.flags.draft && it.msg.flags.seen !== seen).map((it) => it.msg.id);
      if (ids.length) setFlags(ids, { seen }, seen ? t('Mark read') : t('Mark unread'));
    },
    starred: threadStarred,
    moveChoices: (th) => moveChoices([th]), labelChoices: (th) => labelChoices([th]),
    pick: { can: pickable, has: (th) => picked.has(th.id), toggle: (th) => togglePick(th) },
    exportEml: (item) => exportEml(item.msg),
    source: (item) => messageAction('source', item),
    unreadIn: (kind, id) => unreadIds(kind, id).length,
    markAllRead(kind, id) { const ids = unreadIds(kind, id); if (ids.length) setFlags(ids, { seen: true }, t('Mark all as read')); },
    renameLabel(id) { const l = store.doc.labels.find((x) => x.id === id); if (l) labelDialog(l); },
    deleteLabel(id) { deleteLabel(id); ctx.toast(t('Label deleted.'), true); },
  });

  function exportMailbox() {
    const msgs = exportedFolders(store.doc).flatMap((f) => f.messages);
    if (!msgs.length) { ctx.toast(t('There is no mail to export.')); return; }
    // byte for byte what was received; decoded parts are checked too
    const out = exportOut(ctx, { raws: msgs.map((m) => m.raw), decoded: msgs.map((m) => decoded(parseMessage(m.raw))) }, 'mailbox');
    if (!out) return;
    const mbox = buildMbox(msgs.map((m, i) => ({ ...m, raw: out.raws[i] })));
    download(binaryToBytes(mbox), `${safeName(store.doc.title, t('mail'))}.mbox`, 'application/mbox');
    ctx.toast(t('Exported {n} messages', { n: count(msgs.length) }));
  }

  return {
    search: goSearch,
    focusList: () => focusRow(),
    shown() {
      // dates are relative to now, and the viewer's zone may have changed
      tz = ctx.viewerTz();
      closeUnseen();
      nudgeCache = null;
      if (sel.kind === 'nudges' && !nudgesOn()) sel = { kind: 'folder', id: store.doc.folders.find((f) => f.role === 'inbox')?.id ?? store.doc.folders[0]?.id ?? '' };
      renderSide();
      renderList(true);
    },
    busy: () => answering.isOpen(),
    key(e) {
      if (overlayOpen()) {
        if (e.key === 'Escape') return closeTop();
        return false;
      }
      if (answering.isOpen()) return answering.key(e);
      if (files.active()) {
        if (e.key === 'Escape' && openMsg) { closeThread(); return true; }
        if (files.key(e)) return true;
        // Esc with nothing left to clear leaves Files, back to the folder
        if (e.key === 'Escape') { select(sel); rowsBox.focus(); return true; }
      }
      switch (e.key) {
        // the arrow keys scroll an open conversation; j and k always move
        case 'ArrowDown': if (openMsg) return false; moveCursor(1); return true;
        case 'ArrowUp': if (openMsg) return false; moveCursor(-1); return true;
        case 'Escape':
          if (people.closeSheet()) return true;
          if (openMsg) { closeThread(); return true; }
          if (clearPicks()) return true;
          if (query) { search.value = ''; runSearch(); return true; }
          return false;
      }
      return false;
    },
  };
}
