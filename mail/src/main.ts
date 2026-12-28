// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Boot: read the embedded document (behind a password gate when it is a
// bento/enc envelope: safekeep.ts), build the store and the chrome, wire save.
// Everything else lives in its own module (chrome.ts, store.ts, model.ts) so
// the views can be built on top without growing this file.

import './styles.css';
import { configureApp } from '../../kernel/src/app.ts';
import { capturePristine, readEmbeddedDoc, saveFile, parseEnvelope, isBodySealed } from '../../kernel/src/save.ts';
import { startTheme } from '../../kernel/src/theme.ts';
import { t, i18nApi } from './i18n.ts';
import { parseDoc, FORMAT, type MailDoc } from './model.ts';
import { outgoing, HeldTokenError } from './outgoing.ts';
import { Store } from './store.ts';
import { fill, limitInForce, nearlyFullText, sharedCosts, ENGINE_STRING_MAX } from './capacity.ts';
import { mountChrome, APP_NAME } from './chrome.ts';
import { mountViews, viewerTz } from './views.ts';
import { starterDoc } from './starter.ts';
import { SyncEngine } from './sync.ts';
import { mountAccounts } from './accounts.ts';
import { mountSend } from './send.ts';
import { mountOffline } from './offline.ts';
import './invite.ts';   // side effect: registers the invitation card
import { passwordGate, mountSafekeeping, type Safekeeping } from './safekeep.ts';

// Tell the kernel who this app is: must precede any kernel module use
// (window title suffix, save-picker label, update manifest).
configureApp({
  appId: 'bento-mail',
  appName: APP_NAME,
  manifestUrl: 'https://bento.page/releases/mail/manifest.json',
});

// The pristine capture must happen BEFORE any DOM mutation: saves re-serialize
// the captured clone, so nothing the app injects afterwards reaches a file.
capturePristine();

// Theme after the capture, for exactly that reason: `data-theme` is a viewer
// preference and must not travel in the document.
startTheme();

// ───────────────────────────────────────────────────────────── the document

// A password-protected file holds a `bento/enc` envelope in the block (kernel
// save.ts). It opens behind a password gate; while it waits there the shell
// loader is told the app is MOUNTED, though locked (its contract: { doc }
// running, { locked } at a password gate, { refused } painted its own refusal),
// or it would count every path as failed and run the app again on each.
const embedded = readEmbeddedDoc() ?? '';
const envelope = parseEnvelope(embedded);
if (envelope && envelope.kdf === undefined) {
  (window as unknown as { bento: unknown }).bento = { format: FORMAT, locked: true };
  void passwordGate(envelope, APP_NAME).then(({ doc, repaired }) => {
    if (repaired.length) console.warn(`${APP_NAME}: repaired on open: ${repaired.length} repair(s)`);
    boot(doc);
  });
} else if (envelope) {
  // sealed to a person's identity (a key, not a password): nothing here opens it
  refuse(t('This mailbox is sealed to a person’s key, not a password, and bento/mail cannot open it yet.'), 'sealed');
} else {
  const parsed = parseDoc(embedded);
  if (parsed.ok) {
    if (parsed.repaired.length) console.warn(`${APP_NAME}: repaired on open: ${parsed.repaired.join('; ')}`);
    boot(parsed.doc);
  } else if (parsed.err === 'empty') {
    boot(starterDoc(Date.now(), viewerTz()));
  } else {
    refuse(parsed.detail, parsed.err);
  }
}

/** NEVER silently start a new mailbox over a file we could not read (the load
 *  contract, model.ts). Say what happened and stop. */
function refuse(detail: string, err: string): never {
  // Built with textContent, never markup: `detail` carries text FROM THE FILE
  // (an unknown format's own name, a JSON parser's message quoting the bytes).
  const card = document.createElement('div');
  card.style.cssText = 'max-width:44rem;margin:12vh auto;padding:0 2rem;font:15px/1.6 system-ui;color:#e6e9ef';
  const line = (tag: string, text: string, style = '') => {
    const node = document.createElement(tag);
    node.textContent = text;
    if (style) node.style.cssText = style;
    card.append(node);
  };
  line('h1', t('This file could not be opened'), 'font-size:20px');
  line('p', detail);
  line('p', t('Nothing has been changed. Close this tab rather than saving over it.'), 'color:#8d95a3');
  document.body.replaceChildren(card);
  // A neutral title: a file this refuses may be sealed, so the title is the
  // app's name whatever the shell says.
  document.title = APP_NAME;
  // Tell the shell loader this was a deliberate refusal, not a failed start.
  // Without it the loader counts the throw below as a path that failed and
  // paints "This file could not start" over this card.
  (window as unknown as { bento: unknown }).bento = { format: FORMAT, refused: true };
  // The throw is how a module stops here, before the chrome is built over the
  // message. A FIXED sentence: the detail (which quotes the file) is on screen.
  throw new Error(`bento/mail: the document could not be read (${err})`);
}

function boot(doc: MailDoc): void {
  const store = new Store(doc);
  let safe: Safekeeping | undefined;     // set once the views are up, below

  // ─────────────────────────────────────────────────────────────── saving
  //
  // The kernel owns the splice, the File System Access path and the download
  // fallback; the app says when and with what.
  //
  // Resolves with what the kernel did ('saved', 'downloaded', 'cancelled', …),
  // 'held' when outgoing() stopped it, or 'too-big' when no file can hold it. A password-protected document is
  // written encrypted by the kernel (saveFile), with the password it holds.
  async function write(forcePicker = false): Promise<string> {
    const rev = store.rev;
    let out: MailDoc;
    try {
      out = outgoing('doc', store.doc);     // before any bytes, or any file picker
    } catch (e) {
      if (!(e instanceof HeldTokenError)) throw e;
      chrome.alert(t('Not saved. A sign-in token is in this document, at {place}. Remove it, then save again.', { place: e.place }));
      chrome.paintSave();
      return 'held';
    }
    chrome.alert('');
    // A file past the engine's longest string cannot be made at all
    // (capacity.ts): say so rather than fail inside the kernel. Near the limit,
    // say that too, and save.
    if (fill(out, isBodySealed(), limitInForce(), sharedCosts).chars > ENGINE_STRING_MAX) {
      chrome.alert(t('Not saved. This mailbox is too big to save as one file. Delete or export some mail, then save again.'));
      chrome.paintSave();
      return 'too-big';
    }
    chrome.alert(nearlyFullText(out, isBodySealed(), t));
    const result = await saveFile(out, forcePicker);
    // 'copied' wrote a DIFFERENT file, so the open document is still unsaved.
    if (result === 'saved' || result === 'saved-as' || result === 'downloaded') store.markSaved(rev);
    else chrome.paintSave();
    safe?.saved(result, rev === store.rev);
    return result;
  }
  const save = async (forcePicker = false): Promise<void> => { await write(forcePicker); };

  const chrome = mountChrome(store, save);
  const ctx = mountViews(store, chrome, save);
  // Crash recovery, and the password (PLATFORM §4): safekeep.ts.
  safe = mountSafekeeping(ctx, () => write());
  // Provider accounts (JMAP): the bar's status, the Accounts sheet, and a sync
  // on open for every account whose token this device holds (sync.ts).
  const sync = new SyncEngine(store);
  mountAccounts(ctx, sync);
  mountOffline(ctx);
  mountSend(ctx, sync);            // Send through those accounts, with Undo send
  sync.start();

  addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      void save(e.shiftKey);          // ⇧⌘S = save as
    }
  });
  // Leaving with unsaved work costs a prompt: a document that edits itself has
  // no server-side copy to fall back on.
  addEventListener('beforeunload', (e) => { if (store.dirty || safe?.pending()) { e.preventDefault(); e.returnValue = ''; } });

  // The scripting surface, per PLATFORM §7.
  (window as unknown as Record<string, unknown>).bento = {
    format: FORMAT,
    get doc() { return store.doc; },
    store, chrome,
    show: ctx.show,
    // every keyed action (commands.ts): `bento.commands.run('mail.archive')`
    commands: ctx.commands,
    save: (picker = false) => save(picker),
    serialize: () => JSON.stringify(outgoing('doc', store.doc)),
    loadDoc: (json: string) => {
      const next = parseDoc(json);
      if (!next.ok) {
        // The MESSAGE is a fixed sentence: whoever catches this may render it,
        // and `detail` can quote the file. The detail rides on its own property
        // for a scripting caller that wants it, as data.
        const err = new Error(`bento/mail: the document could not be read (${next.err})`);
        if (next.err !== 'empty') Object.assign(err, { detail: next.detail });
        throw err;
      }
      store.replace(next.doc, 'Replace document');
      return true;
    },
    // The language engine, so `bento.i18n.setLocale('x-pseudo')` can audit for
    // unswept strings.
    i18n: i18nApi,
  };
}
