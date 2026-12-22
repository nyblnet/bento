// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Writing a message: new, reply, reply all, forward, and editing a draft.
//
// A written message is real RFC 5322 source from buildMessage. It goes into
// the Drafts folder of the file, or out as a .eml download that any mail
// program can send, or, when the From address belongs to a connected JMAP
// account that can send as it (send.ts route()), out through that account
// with Send. Send is shown only then; otherwise the composer says why, in
// plain words, rather than showing a button that would not do what it says.
// What Send hands on has been through outgoing(), as a .eml download has.
// Send later (sendlater.ts) is the same Send with a time, offered only when
// the account's server can hold mail.
//
// The address a message is written from is the viewer's (localStorage), not
// the file's: the same mailbox file can be opened by someone else.

import { el } from './chrome.ts';
import { t } from './i18n.ts';
import type { AppContext } from './ctx.ts';
import type { Folder, StoredMessage } from './model.ts';
import { uid } from './model.ts';
import { buildMessage, parseMessage, summarize, parseAddressList, binaryToBytes, type Address, type ParsedMessage } from './mime.ts';
import { sanitizeHtml } from './sanitize.ts';
import { freeTime, availabilityLines } from './availability.ts';
import { fmtDay, fmtTime } from './cal-ui.ts';
import { attachAutocomplete } from './people-complete.ts';
import { attachSnippets } from './snippets-ui.ts';
import { openDialog, confirmDialog, textButton, icon, mem, download, safeName, fullDate, byteSize, exportOut, decoded } from './mail-ui.ts';
import { route, routeNote, onRouteChange, hold, setActiveSend } from './send.ts';
import { laterButton, openSendLater, setActiveLater } from './sendlater.ts';

const FROM_KEY = 'bento-mail-from';

export interface Draft {
  to: Address[];
  cc: Address[];
  subject: string;
  text: string;
  inReplyTo?: string;
  references?: string[];
  attachments?: Array<{ filename: string; type: string; bytes: Uint8Array }>;
  /** the stored draft being edited, replaced on save */
  draftId?: string;
  /** dialog title */
  title?: string;
  /** who it is from, when not the viewer's usual address (an Undo send) */
  from?: Address;
  /** what it holds is nowhere else (an Undo send): leaving asks first */
  unsaved?: boolean;
  /** what is written: where a signature goes (snippets-ui.ts); absent is new */
  kind?: 'new' | 'reply' | 'forward' | 'edit';
}

/** The address the viewer writes from, or null when they have not said. */
export function myAddress(): Address | null {
  const list = parseAddressList(mem.get(FROM_KEY) ?? '');
  return list.length && list[0].addr.includes('@') ? list[0] : null;
}

const show = (a: Address): string => (a.name ? `${a.name} <${a.addr}>` : a.addr);
const showList = (list: Address[]): string => list.map(show).join(', ');

/** Ask who the viewer writes as. Runs `then` once there is an answer. */
export function askFrom(then: (me: Address) => void): void {
  const cur = myAddress();
  const name = el('input', 'mv-input');
  name.type = 'text'; name.value = cur?.name ?? ''; name.autocomplete = 'name';
  name.setAttribute('aria-label', t('Your name'));
  name.placeholder = t('Your name');
  const addr = el('input', 'mv-input');
  addr.type = 'email'; addr.value = cur?.addr ?? ''; addr.autocomplete = 'email';
  addr.setAttribute('aria-label', t('Your address'));
  addr.placeholder = t('you@example.com');
  addr.dataset.autofocus = '';
  const err = el('div', 'mv-field-err');
  const save = (): void | false => {
    const parsed = parseAddressList(addr.value.trim());
    if (parsed.length !== 1 || !/^[^@\s]+@[^@\s]+$/.test(parsed[0].addr)) {
      err.textContent = t('Enter one mail address.');
      addr.focus();
      return false;
    }
    const me: Address = { name: name.value.trim(), addr: parsed[0].addr };
    mem.set(FROM_KEY, show(me));
    // after the dialog has closed and given focus back
    setTimeout(() => then(me), 0);
  };
  const submit = (e: KeyboardEvent) => { if (e.key === 'Enter') { e.preventDefault(); if (save() !== false) dlg.close(); } };
  name.addEventListener('keydown', submit);
  addr.addEventListener('keydown', submit);
  const note = el('p', 'mv-dialog-text', t('Messages you write are marked as coming from this address. It is remembered on this device, not in the file.'));
  const dlg = openDialog({
    title: t('What address do you write from?'), cls: 'mv-fromdlg',
    body: [note, name, addr, err],
    actions: [{ label: t('Continue'), kind: 'primary', run: save }],
  });
}

// ─────────────────────────────────────────────────── replies and forwards

/** The text of a message for quoting: its plain part, or its HTML read as text. */
export function quotableText(p: ParsedMessage): string {
  if (p.text.trim()) return p.text.replace(/\r\n?/g, '\n').trimEnd();
  if (!p.html.trim()) return '';
  // Through the sanitizer first, then an inert document: nothing loads or runs,
  // and only the text comes out.
  const doc = new DOMParser().parseFromString(sanitizeHtml(p.html, { remote: false }).html, 'text/html');
  for (const s of Array.from(doc.querySelectorAll('style'))) s.remove();
  for (const b of Array.from(doc.querySelectorAll('br'))) b.replaceWith('\n');
  for (const b of Array.from(doc.querySelectorAll('p, div, tr, li, h1, h2, h3, h4, h5, h6, blockquote'))) b.append('\n');
  return (doc.body.textContent ?? '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

const quote = (text: string): string => text.split('\n').map((l) => (l.startsWith('>') ? `>${l}` : `> ${l}`)).join('\n');

const prefixed = (prefix: string, subject: string): string =>
  (subject.toLowerCase().startsWith(prefix.toLowerCase()) ? subject : `${prefix} ${subject}`.trim());

export function replyDraft(p: ParsedMessage, stored: StoredMessage, all: boolean, me: string, tz: string): Draft {
  const from = p.from[0] ?? { name: stored.sum.fromName, addr: stored.sum.from };
  const sentByMe = !!me && from.addr === me;
  // Replying to your own message means writing to the same people again.
  const to = sentByMe ? p.to.slice() : (p.replyTo.length ? p.replyTo.slice() : [from]);
  const seen = new Set(to.map((a) => a.addr));
  if (me) seen.add(me);
  const cc: Address[] = [];
  if (all) {
    for (const a of sentByMe ? p.cc : [...p.to, ...p.cc]) {
      if (a.addr && !seen.has(a.addr)) { seen.add(a.addr); cc.push(a); }
    }
  }
  const date = fullDate(stored.sum.date, tz);
  const head = date
    ? t('On {date}, {sender} wrote:', { date, sender: show(from) })
    : t('{sender} wrote:', { sender: show(from) });
  const refs = p.references.slice(-20);
  if (p.messageId) refs.push(p.messageId);
  return {
    to, cc,
    subject: prefixed('Re:', p.subject),
    text: `\n\n${head}\n${quote(quotableText(p))}\n`,
    inReplyTo: p.messageId || undefined,
    references: refs,
    title: all ? t('Reply all') : t('Reply'),
    kind: 'reply',
  };
}

export function forwardDraft(p: ParsedMessage, stored: StoredMessage, tz: string): Draft {
  const from = p.from[0] ?? { name: stored.sum.fromName, addr: stored.sum.from };
  const lines = [
    '', '',
    t('---------- Forwarded message ----------'),
    `${t('From')}: ${show(from)}`,
    `${t('Date')}: ${fullDate(stored.sum.date, tz)}`,
    `${t('Subject')}: ${p.subject}`,
    `${t('To')}: ${showList(p.to)}`,
  ];
  if (p.cc.length) lines.push(`${t('Cc')}: ${showList(p.cc)}`);
  lines.push('', quotableText(p), '');
  const refs = p.references.slice(-20);
  if (p.messageId) refs.push(p.messageId);
  return {
    to: [], cc: [],
    subject: prefixed('Fwd:', p.subject),
    text: lines.join('\n'),
    references: refs,
    attachments: p.attachments.map((a, i) => ({ filename: a.filename || `attachment-${i + 1}`, type: a.type, bytes: a.bytes })),
    title: t('Forward'),
    kind: 'forward',
  };
}

/** A stored draft, back in the composer. */
export function editDraft(p: ParsedMessage, stored: StoredMessage): Draft {
  return {
    to: p.to, cc: p.cc, subject: p.subject, text: p.text.replace(/\r\n?/g, '\n'),
    inReplyTo: p.inReplyTo || undefined, references: p.references,
    attachments: p.attachments.map((a, i) => ({ filename: a.filename || `attachment-${i + 1}`, type: a.type, bytes: a.bytes })),
    draftId: stored.id, title: t('Edit draft'), kind: 'edit',
  };
}

/** `mailto:a@b?subject=…&body=…` as a draft. */
export function mailtoDraft(href: string): Draft {
  const d: Draft = { to: [], cc: [], subject: '', text: '' };
  try {
    const u = new URL(href);
    const dec = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };
    d.to = parseAddressList(dec(u.pathname));
    const q = new URLSearchParams(u.search);
    const more = q.get('to');
    if (more) d.to.push(...parseAddressList(more));
    d.cc = parseAddressList(q.get('cc') ?? '');
    d.subject = (q.get('subject') ?? '').slice(0, 500);
    d.text = (q.get('body') ?? '').slice(0, 20_000);
  } catch { /* not a usable address: an empty message */ }
  return d;
}

// ─────────────────────────────────────────────────────────── the composer

/** The Drafts folder, made when the file has none. */
export function draftsFolder(folders: Folder[]): Folder {
  let f = folders.find((x) => x.role === 'drafts');
  if (!f) {
    let id = 'f-drafts';
    while (folders.some((x) => x.id === id)) id = uid('f');
    f = { id, name: 'Drafts', role: 'drafts', messages: [] };
    folders.push(f);
  }
  return f;
}

export function openComposer(ctx: AppContext, init: Draft): void {
  const me = init.from ?? myAddress();
  if (!me) { askFrom(() => openComposer(ctx, init)); return; }

  const field = (label: string, input: HTMLElement): HTMLElement => {
    const row = el('label', 'mv-field');
    row.append(el('span', 'mv-field-k', label), input);
    return row;
  };
  const line = (value: string, placeholder = ''): HTMLInputElement => {
    const i = el('input', 'mv-input mv-input-line');
    i.type = 'text'; i.value = value; i.placeholder = placeholder; i.spellcheck = false;
    i.autocomplete = 'off';
    return i;
  };

  const fromText = el('span', 'mv-compose-from', show(me));
  const change = textButton(t('Change'), () => askFrom((next) => { from = next; fromText.textContent = show(next); refresh(); snip.fromChanged(); }), 'mv-linkbtn');
  let from = me;
  const fromRow = el('div', 'mv-field');
  fromRow.append(el('span', 'mv-field-k', t('From')), fromText, change);

  const to = line(showList(init.to));
  const cc = line(showList(init.cc));
  // the people this file knows, offered as To and Cc are typed (people-complete.ts)
  const mine = () => [from.addr, ...ctx.store.doc.accounts.map((a) => a.address ?? '')];
  attachAutocomplete(to, ctx.store, mine, t('To'));
  attachAutocomplete(cc, ctx.store, mine, t('Cc'));
  const subject = line(init.subject);
  subject.spellcheck = true;
  const text = el('textarea', 'mv-input mv-compose-text');
  text.value = init.text;
  text.setAttribute('aria-label', t('Message'));
  // snippets on `;`, and the signature for this From (before `initial` below)
  const snip = attachSnippets(ctx, { text, to, cc, subject, from: () => from, kind: init.kind ?? 'new' });
  fromRow.append(snip.sigButton);

  const note = el('div', 'mv-compose-note');
  const noteText = el('span', 'mv-compose-note-text');
  note.append(icon('info', 15), noteText);
  const sendErr = el('div', 'mv-field-err mv-compose-err');
  sendErr.setAttribute('role', 'status');

  const body: HTMLElement[] = [fromRow, field(t('To'), to), field(t('Cc'), cc), field(t('Subject'), subject), text];
  const atts = init.attachments ?? [];
  if (atts.length) {
    const row = el('div', 'mv-atts');
    for (const a of atts) {
      const chip = el('span', 'mv-att mv-att-static');
      chip.append(icon('clip', 14), el('span', 'mv-att-name', safeName(a.filename, t('attachment'))), el('span', 'mv-att-size', byteSize(a.bytes.length)));
      row.append(chip);
    }
    body.push(row);
  }
  body.push(note, sendErr);

  const initial = `${to.value}\n${cc.value}\n${subject.value}\n${text.value}`;
  const dirty = () => !!init.unsaved || `${to.value}\n${cc.value}\n${subject.value}\n${text.value}` !== initial;

  const source = (): string => buildMessage({
    from, to: parseAddressList(to.value), cc: parseAddressList(cc.value),
    subject: subject.value.trim(), text: text.value.replace(/\r\n?/g, '\n'),
    date: Date.now(), inReplyTo: init.inReplyTo, references: init.references,
    attachments: atts.length ? atts : undefined,
  });

  const toDrafts = (raw: string, label: string) => {
    const sum = summarize(raw);
    ctx.store.commit((doc) => {
      if (init.draftId) {
        for (const f of doc.folders) {
          const m = f.messages.find((x) => x.id === init.draftId);
          if (m) { m.raw = raw; m.sum = sum; m.added = Date.now(); return; }
        }
      }
      const taken = new Set<string>();
      for (const f of doc.folders) for (const m of f.messages) taken.add(m.id);
      let id = uid('m');
      while (taken.has(id)) id = uid('m');
      draftsFolder(doc.folders).messages.push({ id, raw, sum, flags: { seen: true, draft: true }, labels: [], added: Date.now() });
    }, label);
  };
  const saveDraft = () => {
    toDrafts(source(), t('Save draft'));
    ctx.toast(t('Saved to Drafts'));
  };

  /** Share availability (availability.ts): the free time in the next working days, as lines at the cursor. */
  const AVAIL_DAYS = 5;
  const insertAvailability = () => {
    const tz = ctx.viewerTz();
    const free = freeTime(ctx.store.doc.calendars.flatMap((c) => c.events), { now: Date.now(), tz, days: AVAIL_DAYS, me: [from.addr] });
    const lines = availabilityLines(free, tz, { day: (d) => fmtDay(d, { weekday: 'short', day: 'numeric', month: 'short' }), time: (ms) => fmtTime(ms, tz) });
    if (!lines.length) { ctx.toast(t('No free time in the next {n} working days', { n: AVAIL_DAYS })); return; }
    const at = text.selectionStart ?? text.value.length, end = text.selectionEnd ?? at;
    const before = text.value.slice(0, at), after = text.value.slice(end);
    const block = `${before && !before.endsWith('\n') ? '\n' : ''}${lines.join('\n')}\n${after && !after.startsWith('\n') ? '\n' : ''}`;
    const was = { value: text.value, at, end };
    text.value = before + block + after;
    const caret = before.length + block.length;
    text.focus();
    text.setSelectionRange(caret, caret);
    // setting the value wipes the field's own undo; until the text is changed
    // again, Ctrl+Z (⌘Z) takes the insert back
    availUndo = { ...was, inserted: text.value };
  };
  let availUndo: { value: string; at: number; end: number; inserted: string } | null = null;
  text.addEventListener('keydown', (e) => {
    if (!availUndo || !(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== 'z') return;
    const u = availUndo;
    availUndo = null;
    if (text.value !== u.inserted) return;
    e.preventDefault();
    text.value = u.value;
    text.setSelectionRange(u.at, u.end);
  });
  // ── Send: only when the From address can be sent from (send.ts route())
  const sendBtn = textButton(t('Send'), () => send(), 'mv-primary m-send-btn');
  sendBtn.title = t('Send (⌘↵)');
  let canSend = false;
  let laterMax = 0;
  const laterBtn = laterButton(() => sendLater());
  function sendLater() {
    const r = route(from.addr);
    if (!r.ok || r.delayMax <= 0) { refresh(); return; }
    openSendLater({ tz: ctx.viewerTz(), maxSeconds: r.delayMax, account: r.account, send: (at) => send(at) });
  }
  function refresh() {
    const r = route(from.addr);
    noteText.textContent = routeNote(r, from.addr);
    note.dataset.route = r.ok ? 'send' : r.why;
    canSend = r.ok;
    laterMax = r.ok ? r.delayMax : 0;
    const foot = dlg?.box.querySelector('.mv-dialog-foot');
    if (!foot) return;
    // Send later only where the server can hold the message (sendlater.ts)
    if (laterMax > 0 && !laterBtn.isConnected) foot.insertBefore(laterBtn, sendBtn.parentNode === foot ? sendBtn : null);
    else if (laterMax <= 0 && laterBtn.isConnected) { if (document.activeElement === laterBtn) to.focus(); laterBtn.remove(); }
    const keep = foot.querySelector<HTMLElement>('.m-save-draft');
    keep?.classList.toggle('mv-primary', !r.ok);
    if (r.ok && !sendBtn.isConnected) foot.append(sendBtn);
    else if (!r.ok && sendBtn.isConnected) { if (document.activeElement === sendBtn) keep?.focus(); sendBtn.remove(); }
  }
  function send(at?: number) {
    const r = route(from.addr);
    if (!r.ok) { refresh(); return; }
    const toList = parseAddressList(to.value), ccList = parseAddressList(cc.value);
    if (!toList.some((a) => a.addr.includes('@')) && !ccList.some((a) => a.addr.includes('@'))) {
      sendErr.textContent = t('Add someone to send it to.');
      to.focus();
      return;
    }
    sendErr.textContent = '';
    const raw = source();
    // the same check as a .eml download: the bytes and what they decode to
    const out = exportOut(ctx, { raw, decoded: decoded(parseMessage(raw)) }, 'message');
    if (!out) return;
    // kind 'edit': the text already carries its signature (snippets-ui.ts), never a second
    const again: Draft = { ...init, to: toList, cc: ccList, subject: subject.value, text: text.value, from, unsaved: true, kind: 'edit' };
    dlg.close();                       // optimistic: it is on its way
    hold({
      raw: out.raw, accountId: r.accountId, identityId: r.identityId, draftId: init.draftId,
      reopen: () => openComposer(ctx, again),
      toDrafts: (label) => toDrafts(out.raw, label),
      ...(at !== undefined ? { sendAt: at } : {}),
    });
  }
  const offRoute = onRouteChange(() => refresh());

  const dlg = openDialog({
    title: init.title ?? t('New message'), cls: 'mv-compose', body, cancel: t('Discard'),
    onClose: () => { offRoute(); setActiveSend(null); setActiveLater(null); snip.detach(); },
    mayDismiss: () => {
      if (!dirty()) return true;
      confirmDialog(t('Discard this message?'), t('What you have written will be lost.'), t('Discard'), () => dlg.close(), true);
      return false;
    },
    actions: [
      { label: t('Insert availability'), tip: t('Your free time in the next five working days, from your calendars'), run: () => { insertAvailability(); return false; } },
      {
        label: t('Download .eml'), tip: t('A file any mail program can open and send'),
        run: () => {
          const raw = source();
          const out = exportOut(ctx, { raw, name: subject.value, decoded: decoded(parseMessage(raw)) }, 'message');
          if (out) download(binaryToBytes(out.raw), `${safeName(out.name.trim(), t('message'))}.eml`, 'message/rfc822');
          return false;
        },
      },
      { label: t('Save draft'), kind: 'primary', tip: t('Keep it in the Drafts folder of this file'), run: saveDraft },
    ],
  });
  dlg.box.querySelector('.mv-dialog-foot .mv-primary')?.classList.add('m-save-draft');
  refresh();
  setActiveSend(() => send());
  setActiveLater(() => { if (laterMax > 0) sendLater(); });
  // ⌘Enter sends when it can; otherwise it does the nearest honest thing.
  dlg.box.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key === 'Enter') {
      e.preventDefault();
      if (laterMax > 0) sendLater();
      return;
    }
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault();
      if (canSend) send(); else { saveDraft(); dlg.close(); }
    }
  });
  // a reply starts in the text, above the quote; a new message starts at To
  if (init.to.length) { text.focus(); text.setSelectionRange(0, 0); text.scrollTop = 0; } else to.focus();
}
