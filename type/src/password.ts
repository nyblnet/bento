// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Password protection — the gate an encrypted file opens behind, and the Save
// menu's "Save with password…" / "Change password…" / "Save without password".
//
// ALL OF THE CRYPTOGRAPHY IS THE KERNEL'S (kernel/src/save.ts): the `bento/enc`
// envelope (PBKDF2-SHA-256 → AES-GCM-256 over the document JSON, inside the
// plaintext #bento-doc block, so the splice contract still holds), and the
// in-memory password that makes every later write — ⌘S, a copy, an invite,
// a self-update — encrypted too. This file is only the two surfaces slides
// already has, rebuilt in type's look and with DOM, never markup strings.
//
// What the kernel's seal flag (isBodySealed) then switches off elsewhere in
// type, with nothing here to remember: plaintext snapshots in IndexedDB
// (autosave.ts canSnapshot / checkRecovery), the no-JS first-page preview
// (preview.ts), and the document title in the tab (main.ts paintTitle).

import './password.css';
import { decryptEnvelope, setEncryptionPassword, isEncryptionActive, type EncEnvelope } from '../../kernel/src/save.ts';
import { versionNamesKey } from './versions.ts';
import { clearRecovery, clearVersions } from '../../kernel/src/autosave.ts';
import { t } from './i18n.ts';

// ─────────────────────────────────────────────────────────────── the gate

/**
 * An encrypted file: ask for the password (looping on failure), then hand the
 * decrypted JSON to `boot`. The caller has already published the loader's
 * `{ locked: true }` stub — synchronously, before this runs.
 *
 * A wrong password and a right password over a damaged envelope look the same
 * here (AES-GCM refuses both), and say the same thing: there is nothing more
 * a reader could act on.
 */
export function passwordGate(env: EncEnvelope, boot: (json: string) => void): void {
  const gate = document.createElement('div');
  gate.className = 't-pwgate';
  // Outside the paper and after the pristine capture, so it can never reach a
  // saved file — marked anyway, as everything the runtime adds to <body> is.
  gate.setAttribute('data-bento-transient', '');
  const card = document.createElement('form');
  card.className = 't-pwcard';
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-modal', 'true');

  const mark = document.createElement('div');
  mark.className = 't-pwmark';
  mark.setAttribute('aria-hidden', 'true');
  mark.innerHTML = LOCK_SVG;   // a constant of ours, not document content

  const h = document.createElement('h1');
  h.id = 't-pwgate-h';
  h.textContent = t('This file is encrypted.');
  card.setAttribute('aria-labelledby', h.id);
  const p = document.createElement('p');
  p.textContent = t('Enter the password to open this document.');

  const input = document.createElement('input');
  input.type = 'password';
  input.autocomplete = 'current-password';
  input.setAttribute('aria-label', t('Password'));
  const err = document.createElement('div');
  err.className = 't-pwerr';
  err.setAttribute('role', 'alert');
  const button = document.createElement('button');
  button.type = 'submit';
  button.textContent = t('Unlock');

  card.append(mark, h, p, input, button, err);
  gate.append(card);
  document.body.append(gate);
  document.getElementById('bento-splash')?.remove();

  let busy = false;
  card.addEventListener('submit', async (e) => {
    e.preventDefault();
    const pass = input.value;
    if (!pass || busy) return;
    busy = true;
    button.disabled = true;
    err.textContent = '';
    const json = await decryptEnvelope(env, pass);
    busy = false;
    button.disabled = false;
    if (json === null) {
      err.textContent = t('Wrong password — try again');
      input.select();
      return;
    }
    // Saves and updates keep writing encrypted from here on.
    setEncryptionPassword(pass);
    gate.remove();
    boot(json);
  });
  input.focus();
}

// ───────────────────────────────────────────────── setting a password

/** The double-entry dialog. Resolves the new password, or null on cancel. */
export function promptPassword(): Promise<string | null> {
  return new Promise((resolve) => {
    const back = document.createElement('div');
    back.className = 't-overlay';
    const card = document.createElement('form');
    card.className = 't-dlg t-pwdlg';
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-modal', 'true');

    const h = document.createElement('h2');
    h.className = 't-dlg-title';
    h.id = 't-pwdlg-h';
    h.textContent = isEncryptionActive() ? t('Change password') : t('Save with password');
    card.setAttribute('aria-labelledby', h.id);
    const warn = document.createElement('p');
    warn.className = 't-note';
    warn.textContent = t('The password cannot be recovered — if it is lost, the file is lost.');

    const field = (label: string) => {
      const l = document.createElement('label');
      l.className = 't-pwfield';
      const s = document.createElement('span');
      s.textContent = label;
      const i = document.createElement('input');
      i.type = 'password';
      i.autocomplete = 'new-password';
      l.append(s, i);
      return { l, i };
    };
    const a = field(t('Password'));
    const b = field(t('Confirm password'));
    const hint = document.createElement('div');
    hint.className = 't-pwhint';
    hint.setAttribute('aria-live', 'polite');
    const err = document.createElement('div');
    err.className = 't-pwerr';
    err.setAttribute('role', 'alert');

    const foot = document.createElement('div');
    foot.className = 't-dlg-foot t-pwfoot';
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 't-btn';
    cancel.textContent = t('Cancel');
    const ok = document.createElement('button');
    ok.type = 'submit';
    ok.className = 't-btn t-primary';
    ok.textContent = t('Set password');
    foot.append(cancel, ok);

    card.append(h, warn, a.l, b.l, hint, err, foot);
    back.append(card);

    const done = (v: string | null) => {
      back.remove();
      document.removeEventListener('keydown', onKey, true);
      resolve(v);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(null); return; }
      // keep Tab inside the dialog
      if (e.key === 'Tab') {
        const f = [a.i, b.i, cancel, ok];
        const at = f.indexOf(document.activeElement as never);
        if (e.shiftKey && at <= 0) { e.preventDefault(); ok.focus(); }
        else if (!e.shiftKey && at === f.length - 1) { e.preventDefault(); a.i.focus(); }
      }
    };
    a.i.addEventListener('input', () => {
      const s = strength(a.i.value);
      hint.textContent = a.i.value ? [t('Weak password'), t('Fair password'), t('Strong password')][s] : '';
      hint.dataset.s = String(s);
    });
    cancel.addEventListener('click', () => done(null));
    back.addEventListener('mousedown', (e) => { if (e.target === back) done(null); });
    card.addEventListener('submit', (e) => {
      e.preventDefault();
      if (!a.i.value) { err.textContent = t('Enter a password'); a.i.focus(); return; }
      if (a.i.value !== b.i.value) { err.textContent = t('Passwords do not match'); b.i.select(); return; }
      done(a.i.value);
    });
    document.addEventListener('keydown', onKey, true);
    document.body.append(back);
    a.i.focus();
  });
}

/** 0 weak · 1 fair · 2 strong. A hint, not a policy: nothing is refused. */
export function strength(p: string): 0 | 1 | 2 {
  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter(r => r.test(p)).length;
  if (p.length >= 14 || (p.length >= 10 && classes >= 3)) return 2;
  if (p.length >= 8 && classes >= 2) return 1;
  return 0;
}

// ───────────────────────────────────────────────── the Save menu rows

export interface PasswordHost {
  docId(): string;
  /** save THIS file (not a copy) — the next write is the one that seals it */
  save(): Promise<void>;
  /** repaint what depends on the seal: the tab title, the Save button */
  repaint(): void;
  toast(msg: string): void;
}

type Row = [icon: string, label: string, tip: string, run: () => void];

/**
 * Save ▾'s password rows (DECISIONS 2026-10-30: Save holds only the ways to
 * SAVE, with or without a password — slides' arrangement).
 */
export function passwordRows(host: PasswordHost): Row[] {
  const set = async () => {
    const pass = await promptPassword();
    if (pass === null) return;
    setEncryptionPassword(pass);
    host.repaint();   // the document title leaves the tab now, not at the next save
    // Plaintext snapshots written to IndexedDB BEFORE the password existed
    // would otherwise linger for weeks beside the ciphertext — the exact leak
    // the password is meant to close. From here on autosave writes none.
    const id = host.docId();
    await Promise.all([clearRecovery(id), clearVersions(id)]);
    // and the NAMES of those versions, which can say as much ("Offer at 3M")
    try { localStorage.removeItem(versionNamesKey(id)); } catch { /* private mode: nothing was kept */ }
    host.toast(t('Encrypted — remember this password; it cannot be recovered'));
    await host.save();
  };
  if (isEncryptionActive()) {
    return [
      [LOCK_SVG, t('Change password…'), t('Pick a new password for this file — takes effect on the next save.'), () => void set()],
      [UNLOCK_SVG, t('Save without password'),
        t('Stop encrypting this file — the next save writes it as plain, readable JSON again.'),
        () => {
          setEncryptionPassword(null);
          host.repaint();
          host.toast(t('Password removed — the next save writes an unencrypted file'));
          void host.save();
        }],
    ];
  }
  return [[LOCK_SVG, t('Save with password…'),
    t('Protect this file with a password: the document (collaboration keys included) is encrypted at rest with AES-256. The password cannot be recovered.'),
    () => void set()]];
}

// The house icon recipe, exactly (icons.ts: 24px box at 16px, stroke 2,
// currentColor) — kept here rather than in icons.ts, which #1146 is editing.
const svg = (d: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const LOCK_SVG = svg('<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>');
const UNLOCK_SVG = svg('<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 7.5-1.9"/>');
