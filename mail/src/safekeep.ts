// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Keeping a mailbox safe between saves (docs/PLATFORM.md §4): the password
// envelope, the gate an encrypted file opens behind, and crash recovery.
//
// THE PASSWORD. A protected file keeps the plaintext `#bento-doc` block (the
// splice contract) holding a `bento/enc` envelope instead of the document
// (kernel save.ts: PBKDF2-SHA-256 to AES-GCM-256). The password is held in the
// kernel's memory for the session, so every save stays encrypted. It is never
// logged, stored, or put in the DOM longer than the field it is typed into.
// Turning it on WAITS for the mail cache to be cleared (cache.ts
// sealDocument, DECISIONS 2026-11-30); a clear that fails is reported and the
// password is not set.
//
// RECOVERY. After edits, debounced and paced by what the last copy cost
// (recoverygate.ts copyDelay: a large mailbox is not frozen every few
// messages), ONE copy of the document goes to the
// kernel's per-app IndexedDB store (autosave.ts putRecovery) under its docId,
// made from what outgoing() returns, like every other way out: a copy that
// would carry a sign-in token is not written. On open, a copy that differs
// from the file is offered in a banner (Restore / Discard), through the gate
// in recoverygate.ts. A protected document keeps NO plaintext copy: nothing is
// written while the body is sealed, nor after Remove password until the plain
// file has been saved, and opening or protecting one deletes the
// copies an earlier, unprotected session left. There is no version timeline:
// a mailbox can be hundreds of megabytes, and twenty of them in the browser
// would cost more than they give before there is a screen to browse them.
//
// Every element is built with textContent. Nothing here reads message text.

import './safekeep.css';
import {
  decryptEnvelope, setEncryptionPassword, isEncryptionActive, isBodySealed, type EncEnvelope,
} from '../../kernel/src/save.ts';
import { putRecovery, getRecovery, clearRecovery, clearVersions, pruneOld, recoveryLooksOlder } from '../../kernel/src/autosave.ts';
import { parseDoc, type MailDoc } from './model.ts';
import { outgoing, HeldTokenError } from './outgoing.ts';
import { sealDocument, unsealDocument } from './cache.ts';
import { gateRecovery, copyDelay } from './recoverygate.ts';
import { el } from './chrome.ts';
import { openDialog, confirmDialog } from './mail-ui.ts';
import { t } from './i18n.ts';
import type { AppContext } from './ctx.ts';

// ───────────────────────────────────────────────────────── the password gate

/**
 * An encrypted mailbox: ask, then resolve with the document. A wrong password
 * changes nothing and asks again. The password is handed to the kernel only
 * once the document inside has been read.
 */
export function passwordGate(env: EncEnvelope, appName: string): Promise<{ doc: MailDoc; repaired: string[] }> {
  document.title = appName;          // the file's own title is the app's while sealed
  const wrap = el('div', 'm-gate');
  const card = el('form', 'm-gate-card');
  card.setAttribute('aria-labelledby', 'm-gate-title');
  const head = el('h1', 'm-gate-title', t('This mailbox is locked'));
  head.id = 'm-gate-title';
  const lead = el('p', 'm-gate-text', t('Enter its password to open it.'));
  const input = el('input', 'mv-input m-gate-input');
  input.type = 'password';
  input.autocomplete = 'current-password';
  input.setAttribute('aria-label', t('Password'));
  const go = el('button', 'mv-btn mv-primary m-gate-go', t('Unlock'));
  go.type = 'submit';
  const row = el('div', 'm-gate-row');
  row.append(input, go);
  const err = el('p', 'm-gate-err');
  err.setAttribute('role', 'alert');
  card.append(head, lead, row, err);
  wrap.append(card);
  document.body.append(wrap);
  input.focus();

  return new Promise((resolve) => {
    let busy = false;
    card.addEventListener('submit', async (e) => {
      e.preventDefault();
      const pass = input.value;
      if (!pass || busy) return;
      busy = true;
      go.disabled = true;
      err.textContent = '';
      const json = await decryptEnvelope(env, pass);
      busy = false;
      go.disabled = false;
      if (json === null) { err.textContent = t('That password does not open this mailbox. Try again.'); input.select(); return; }
      const res = parseDoc(json);
      if (!res.ok) { err.textContent = t('Unlocked, but the mailbox inside could not be read. Nothing has been changed.'); return; }
      setEncryptionPassword(pass);   // held in memory: every save stays encrypted
      input.value = '';
      wrap.remove();
      resolve({ doc: res.doc, repaired: res.repaired });
    });
  });
}

// ───────────────────────────────────────────────────────────── wiring

export interface Safekeeping {
  /** A password change that has not reached the file yet. */
  pending(): boolean;
  /** Call after every save of this file with what it did. */
  saved(result: string, current: boolean): void;
}

/**
 * Wire recovery and the password commands into a running app. `save` writes
 * the file and resolves with the kernel's result ('saved', 'cancelled', …).
 */
export function mountSafekeeping(ctx: AppContext, save: () => Promise<string>): Safekeeping {
  const { store, chrome } = ctx;
  let pending = false;
  // The password was removed, but the file on disk is still encrypted until a
  // save of it succeeds: until then it is still a protected document, so no
  // plaintext copy is written, and the cache's marker stays.
  let removing = false;

  // ── recovery copies
  let timer: ReturnType<typeof setTimeout> | undefined;
  let writing = false, again = false;
  // What the last copy cost and when it ended, to pace the next (copyDelay).
  let lastCost = 0, lastEnd = 0;
  const putCopy = async (): Promise<void> => {
    if (writing) { again = true; return; }
    // Sealed: no plaintext copy, ever (the kernel refuses too, as a backstop).
    if (isBodySealed() || removing || !store.dirty) return;
    const start = performance.now();
    let copy: MailDoc;
    try { copy = outgoing('doc', store.doc); }
    catch (e) { if (e instanceof HeldTokenError) return; throw e; }
    writing = true;
    let stored = false, syncCost = 0;
    try {
      const put = putRecovery(copy);         // serializes before it returns
      syncCost = performance.now() - start;
      // A write IndexedDB refuses at commit (Chromium's ~130 MB value limit)
      // can leave the kernel's promise unanswered: give up waiting rather than
      // stop making copies for the rest of the session.
      let wait: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<false>((r) => { wait = setTimeout(() => r(false), Math.max(5000, 10 * syncCost)); });
      try { stored = await Promise.race([put, late]); } finally { clearTimeout(wait); }
    } catch { /* best effort: tried again below or on the next edit */ } finally { writing = false; }
    lastEnd = performance.now();
    // Pace by what the page paid: the whole write when it landed, only the
    // part that held the page when it did not (time spent waiting is free).
    lastCost = stored ? lastEnd - start : syncCost;
    if (again || !stored) { again = false; schedule(); }
  };
  const schedule = () => {
    clearTimeout(timer);
    if (isBodySealed() || removing) return;
    timer = setTimeout(() => { void putCopy(); }, copyDelay(lastCost, performance.now() - lastEnd));
  };
  store.on((_doc, why) => { if (why !== 'saved' && why !== 'remote') schedule(); });
  void pruneOld();
  void offerRecovery(ctx);

  // ── the password
  const purgeCopies = async (docId: string) => { await clearRecovery(docId); await clearVersions(docId); };

  const writeSealed = async (done: string) => {
    const result = await save();
    if (result === 'saved' || result === 'saved-as' || result === 'downloaded') { pending = false; ctx.toast(done); }
    else chrome.alert(t('The password is changed here, but the file is not until it is saved. Save to finish.'));
  };

  const setPassword = (pass: string) => void (async () => {
    const docId = store.doc.docId;
    try {
      // DECISIONS 2026-11-30: the cache's plaintext is cleared FIRST, and
      // nothing says the document is protected unless that clear committed.
      await sealDocument(docId);
    } catch {
      chrome.alert(t('The password was not set: the mail stored on this device could not be cleared. Close other tabs of this mailbox and try again.'));
      return;
    }
    clearTimeout(timer);
    removing = false;
    setEncryptionPassword(pass);
    await purgeCopies(docId);
    pending = true;
    chrome.setTitle();
    await writeSealed(t('Password set. The saved file is encrypted.'));
  })();

  const removePassword = () => void (async () => {
    setEncryptionPassword(null);
    pending = true;
    removing = true;            // until the plain file is saved (saved(), below)
    clearTimeout(timer);
    await writeSealed(t('Password removed. The saved file is no longer encrypted.'));
  })();

  ctx.commands.add(
    { id: 'file.password', group: 'file', label: () => (isEncryptionActive() ? t('Change password…') : t('Set password…')), run: () => openPasswordDialog(setPassword) },
    { id: 'file.remove-password', group: 'file', label: () => t('Remove password'), enabled: () => isEncryptionActive(),
      run: () => confirmDialog(t('Remove the password?'), t('The file will be saved without encryption: anyone with a copy of it can read the mail in it.'), t('Remove password'), removePassword, true) },
  );

  // Opened sealed: copies an unprotected session left are deleted, and the
  // cache keeps nothing for this document either.
  if (isBodySealed()) {
    void sealDocument(store.doc.docId).catch(() => {
      chrome.alert(t('The mail stored on this device for this mailbox could not be cleared. Close other tabs of it and reopen.'));
    });
  }

  return {
    pending: () => pending,
    saved(result, current) {
      if (result === 'saved' || result === 'saved-as' || result === 'downloaded') {
        pending = false;
        if (removing && !isEncryptionActive()) {
          // the file is plain now: the cache may keep this mailbox again
          removing = false;
          void unsealDocument(store.doc.docId).catch(() => { /* the marker only keeps the cache in memory: safe to leave */ });
          if (store.dirty) schedule();
        }
      }
      // Only when the file holds what is on screen: otherwise the copy is the
      // one place the newer edit lives.
      if ((result === 'saved' || result === 'saved-as') && current) void clearRecovery(store.doc.docId);
    },
  };
}

/** Ask for a new password, twice. `done` runs with it once both match. */
function openPasswordDialog(done: (pass: string) => void): void {
  const field = (label: string, auto: AutoFill) => {
    const wrap = el('label', 'm-pass-field');
    wrap.append(el('span', 'm-pass-label', label));
    const input = el('input', 'mv-input');
    input.type = 'password';
    input.autocomplete = auto;
    wrap.append(input);
    return { wrap, input };
  };
  const a = field(t('New password'), 'new-password');
  const b = field(t('Type it again'), 'new-password');
  const err = el('p', 'm-gate-err');
  err.setAttribute('role', 'alert');
  const note = el('p', 'mv-dialog-text', t('The saved file is encrypted with this password. Without it the mail cannot be read by anyone, you included: there is no way to recover it.'));
  const submit = (): void | false => {
    if (!a.input.value) { err.textContent = t('Type a password.'); a.input.focus(); return false; }
    if (a.input.value !== b.input.value) { err.textContent = t('The two passwords are different.'); b.input.select(); return false; }
    const pass = a.input.value;
    a.input.value = ''; b.input.value = '';
    done(pass);
  };
  const dlg = openDialog({
    title: isEncryptionActive() ? t('Change password') : t('Set a password'),
    cls: 'm-pass-dialog',
    body: [note, a.wrap, b.wrap, err],
    actions: [{ label: isEncryptionActive() ? t('Change password') : t('Set password'), kind: 'primary', run: submit }],
  });
  for (const input of [a.input, b.input]) {
    input.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      if (submit() !== false) dlg.close();
    });
  }
}

// ───────────────────────────────────────────────────────────── the offer

async function offerRecovery(ctx: AppContext): Promise<void> {
  const { store } = ctx;
  const docId = store.doc.docId;
  if (isBodySealed()) {
    // A sealed mailbox is never offered a plaintext copy, and the ones left
    // for it are deleted (only this docId's).
    await clearRecovery(docId);
    await clearVersions(docId);
    return;
  }
  const snap = await getRecovery(docId);
  if (!snap || store.doc.docId !== docId) return;
  const first = gateRecovery(snap.json, store.doc);
  if (!first.ok) return;
  const older = recoveryLooksOlder(snap, store.doc);
  const when = new Date(snap.at).toLocaleString();
  const bar = el('div', 'm-recover');
  bar.setAttribute('role', 'region');
  bar.setAttribute('aria-label', t('Unsaved changes'));
  bar.append(el('span', 'm-recover-text', older
    ? t('This browser has unsaved changes to this mailbox from {when}, but they look older than the file. Restore them anyway?', { when })
    : t('This browser has unsaved changes to this mailbox from {when}, made after the file was last saved.', { when })));
  const close = () => bar.remove();
  const restore = el('button', 'mv-btn mv-primary', t('Restore'));
  restore.type = 'button';
  restore.addEventListener('click', () => {
    // gated again against the mailbox as it is NOW
    const g = gateRecovery(snap.json, store.doc);
    if (!g.ok) { ctx.toast(t('Those changes could not be restored')); close(); return; }
    store.replace(g.doc, t('Restore unsaved changes'));
    close();
    ctx.toast(t('Unsaved changes restored. Save to keep them in the file.'));
  });
  const discard = el('button', 'mv-btn', t('Discard'));
  discard.type = 'button';
  discard.title = t('Delete the copy this browser kept');
  discard.addEventListener('click', () => { void clearRecovery(docId, snap.at); close(); });
  const keep = el('button', 'mv-btn', older ? t('Keep the file') : t('Not now'));
  keep.type = 'button';
  keep.title = t('Open the file as it is and keep the copy for later');
  keep.addEventListener('click', close);
  bar.append(restore, discard, keep);
  bar.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; }
    // Enter and Space press the focused button. Stopped here so the app's
    // single-key commands (Enter opens a conversation) never take them first.
    if ((e.key === 'Enter' || e.key === ' ') && (e.target as HTMLElement).tagName === 'BUTTON') e.stopPropagation();
  });
  document.body.append(bar);
  (older ? keep : restore).focus();
}
