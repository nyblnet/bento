// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// "Save as new mailbox…" and "Print", the two ways a conversation leaves the
// app for someone else to read.
//
// SAVE AS NEW MAILBOX. Conversations (one, the ones a search or a folder
// lists) become a NEW bento/mail document (handover.ts: a fresh docId, no
// accounts, only the labels used, calendars only when asked) written into the
// shell this file booted with, as its own .bento.html: one file that opens
// anywhere with the reader in it. It goes out the one way out: outgoing()
// before any bytes, then the kernel's plain serializeFile() and its
// share-purpose file picker (or a download). The open document is not touched:
// not changed, not marked saved, and its file handle stays where it was.
//
// NO PASSWORD for the new file yet. The kernel encrypts only with the OPEN
// document's password (save.ts keeps one per page); encrypting a second
// document with its own would need a kernel export that takes the password as
// an argument. The dialog says the new file is not protected.
//
// PRINT. A conversation as paper: headers, the body as plain text (an HTML
// body's words, read as text by print-text.ts, never drawn here), attachment
// names. Built with textContent only into a print-only box; the print
// stylesheet hides the app around it. Mail content never runs in this page.
//
// Every string here is built with textContent. Message data never reaches
// markup or an attribute.

import './handover.css';
import { el } from './chrome.ts';
import { t } from './i18n.ts';
import type { AppContext } from './ctx.ts';
import type { MailDoc } from './model.ts';
import type { Thread, ThreadMessage } from './thread.ts';
import { isRemoteMessage } from './remote.ts';
import { handover, messagesOf, invitationUids } from './handover.ts';
import { printableBody } from './print-text.ts';
import { outgoing, HeldTokenError } from './outgoing.ts';
import { parseMessage, type Address } from './mime.ts';
import { openDialog, overlayOpen, count, fullDate, safeName } from './mail-ui.ts';
import { serializeFile, writeUpdatedFileAs, isBodySealed } from '../../kernel/src/save.ts';

export interface HandoverHost {
  /** the conversations the list shows now (a folder, a label or a search) */
  listed(): Thread[];
  /** what the list is: the folder's or label's name, or the search typed */
  listName(): string;
  /** true when the list is a search */
  searching(): boolean;
  /** the conversation open in the reader, if any */
  opened(): Thread | null;
  /** the conversation is what is on screen: the mail view, with nothing over it */
  visible(): boolean;
  /** the subject to show: the person's own name for it, else the mail's */
  subject(th: Thread): string;
}

export interface Handover {
  /** the dialog for these conversations */
  open(threads: Thread[], suggestedTitle: string): void;
  /** the dialog for what the list shows */
  openListed(): void;
  /** print one conversation */
  print(th: Thread): void;
}

const newDocId = (): string => {
  const r = globalThis.crypto?.randomUUID?.();
  if (r) return r;
  const b = new Uint8Array(16);
  globalThis.crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
};

export function mountHandover(ctx: AppContext, host: HandoverHost): Handover {
  const { store } = ctx;

  function open(threads: Thread[], suggestedTitle: string) {
    if (!threads.length) { ctx.toast(t('There are no conversations here to save.')); return; }
    const doc = store.doc;
    const ids = threads.map((th) => th.id);
    const { ids: msgIds } = messagesOf(doc, ids);
    const kept = doc.folders.flatMap((f) => f.messages.filter((m) => msgIds.has(m.id)));
    const uids = invitationUids(kept);
    const related = doc.calendars.reduce((n, c) => n + c.events.filter((e) => uids.has(e.uid)).length, 0);

    const body: HTMLElement[] = [];
    const nameRow = el('label', 'mh-field');
    nameRow.append(el('span', 'mh-field-k', t('Title')));
    const name = el('input', 'mv-input mh-title');
    name.value = suggestedTitle;
    name.setAttribute('aria-label', t('Title of the new mailbox'));
    name.spellcheck = false;
    name.dataset.autofocus = '1';
    nameRow.append(name);
    body.push(nameRow);

    const n = threads.length;
    body.push(el('p', 'mv-dialog-text mh-what', n === 1
      ? t('1 conversation, {m} messages, copied exactly as received, with their flags and labels.', { m: count(kept.length) })
      : t('{n} conversations, {m} messages, copied exactly as received, with their flags and labels.', { n: count(n), m: count(kept.length) })));

    // the mailbox itself never stores these (remote.ts): the new file will
    const synced = kept.filter((m) => isRemoteMessage(m.id)).length;
    if (synced) body.push(el('p', 'mv-dialog-text mh-synced', synced === 1
      ? t('1 of these messages is on your mail server, not in this file. It will be stored in the new file.')
      : t('{n} of these messages are on your mail server, not in this file. They will be stored in the new file.', { n: count(synced) })));

    const checks: Record<string, HTMLInputElement> = {};
    const check = (key: string, label: string, tip: string) => {
      const box = el('input', 'mh-check-box');
      box.type = 'checkbox';
      box.checked = false;
      box.dataset.opt = key;
      const row = el('label', 'mh-check');
      row.title = tip;
      row.append(box, el('span', '', label));
      checks[key] = box;
      body.push(row);
    };
    check('calendars', related === 1 ? t('Include calendars (1 event these messages invite to)')
      : t('Include calendars ({n} events these messages invite to)', { n: count(related) }),
      t('Events in your calendars that an invitation in these messages is about'));
    if (doc.rules.length) check('rules', t('Include rules'), t('The rules of this mailbox'));
    if (doc.templates.length) check('templates', t('Include templates'), t('The templates of this mailbox'));
    if (doc.signatures.length) check('signatures', t('Include signatures'), t('The signatures of this mailbox'));

    body.push(el('p', 'mv-dialog-text mh-note', isBodySealed()
      ? t('This mailbox is protected, the new file will not be: it has no accounts and no password, and anyone who has it can read it. This mailbox is not changed.')
      : t('The new file has no accounts and no password. It opens anywhere, on its own. This mailbox is not changed.')));
    const err = el('p', 'mv-field-err');
    body.push(err);

    const dlg = openDialog({
      title: t('Save as new mailbox'), cls: 'mh-dialog', body,
      actions: [{
        label: t('Save new mailbox'), kind: 'primary',
        run: () => {
          const title = name.value.trim();
          if (!title) { err.textContent = t('Give the new mailbox a title.'); name.focus(); return false; }
          void write(store.doc, ids, title, {
            calendars: checks.calendars?.checked ?? false,
            rules: checks.rules?.checked ?? false,
            templates: checks.templates?.checked ?? false,
            signatures: checks.signatures?.checked ?? false,
          });
        },
      }],
    });
    name.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); (dlg.box.querySelector('.mv-primary') as HTMLButtonElement | null)?.click(); }
    });
    name.select();
  }

  async function write(doc: MailDoc, ids: string[], title: string, o: { calendars: boolean; rules: boolean; templates: boolean; signatures: boolean }) {
    const res = handover(doc, ids, { docId: newDocId(), title, now: new Date().toISOString(), ...o });
    let out: MailDoc;
    try {
      out = outgoing('doc', res.doc);        // before any bytes, or any file picker
    } catch (e) {
      if (!(e instanceof HeldTokenError)) throw e;
      ctx.chrome.alert(t('Not saved. A sign-in token is in what you are saving, at {place}.', { place: e.place }));
      return;
    }
    ctx.chrome.alert('');
    const html = serializeFile(out);         // plain, into the shell this file booted with
    const fileName = `${safeName(title, t('Mailbox'))}.bento.html`;
    let done = false;
    try {
      done = await writeUpdatedFileAs(html, out, { suggestedName: fileName, purpose: 'share' });
    } catch (e) {
      console.warn('bento/mail: the new mailbox was not written', e);
      ctx.toast(t('The new mailbox was not saved.'));
      return;
    }
    if (!done) return;
    ctx.toast(res.conversations === 1
      ? t('Saved 1 conversation as {name}', { name: fileName })
      : t('Saved {n} conversations as {name}', { n: count(res.conversations), name: fileName }));
  }

  function openListed() {
    const threads = host.listed();
    const base = host.searching() ? `“${host.listName()}”` : host.listName();
    const n = threads.length;
    open(threads, n === 1 ? t('{name} — 1 conversation', { name: base }) : t('{name} — {n} conversations', { name: base, n: count(n) }));
  }

  // ─────────────────────────────────────────────────────────────── print
  let sheet: HTMLElement | null = null;
  const done = () => {
    sheet?.remove();
    sheet = null;
    document.documentElement.classList.remove('mh-printing');
  };
  addEventListener('afterprint', done);

  const people = (list: Address[]): string => list.map((a) => (a.name ? `${a.name} <${a.addr}>` : a.addr)).join(', ');

  function print(th: Thread) {
    done();
    const tz = ctx.viewerTz();
    const root = el('div', 'mh-print');
    root.setAttribute('aria-hidden', 'true');
    root.append(el('h1', 'mh-print-subject', host.subject(th)));
    root.append(el('p', 'mh-print-meta', th.items.length === 1 ? t('1 message') : t('{n} messages', { n: count(th.items.length) })));
    for (const it of th.items) root.append(printMessage(it, tz));
    document.body.append(root);
    sheet = root;
    document.documentElement.classList.add('mh-printing');
    try { window.print(); } catch { done(); }
  }

  function printMessage(it: ThreadMessage, tz: string): HTMLElement {
    const box = el('article', 'mh-print-msg');
    let p: ReturnType<typeof parseMessage> | null = null;
    try { p = parseMessage(it.msg.raw); } catch { p = null; }
    const head = el('dl', 'mh-print-head');
    const row = (k: string, v: string) => {
      if (!v) return;
      head.append(el('dt', '', k), el('dd', '', v));
    };
    row(t('From'), p ? people(p.from) : it.msg.sum.from);
    row(t('To'), p ? people(p.to) : it.msg.sum.to.join(', '));
    if (p?.cc.length) row(t('Cc'), people(p.cc));
    row(t('Date'), fullDate(it.msg.sum.date, tz));
    row(t('Subject'), p?.subject ?? it.msg.sum.subject);
    const files = p ? [...p.attachments].map((a) => a.filename || t('(unnamed)')) : [];
    if (files.length) row(t('Attachments'), files.join(', '));
    box.append(head);
    const text = p ? printableBody(p.text, p.html) : it.msg.sum.snippet;
    box.append(el('div', 'mh-print-body', text || t('(no text)')));
    return box;
  }

  // ⌘P prints the open conversation. Anywhere else, the browser's own print.
  addEventListener('keydown', (e) => {
    if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== 'p') return;
    const th = host.visible() && !overlayOpen() ? host.opened() : null;
    if (!th) return;
    e.preventDefault();
    print(th);
  });

  ctx.commands.add(
    { id: 'file.handover', group: 'file', label: () => t('Save as new mailbox…'), run: () => openListed() },
    {
      id: 'mail.print', group: 'triage', label: () => t('Print conversation'), shown: '⌘P', view: 'mail',
      enabled: () => host.visible() && !!host.opened(), run: () => { const th = host.opened(); if (th) print(th); },
    },
  );

  return { open, openListed, print };
}
