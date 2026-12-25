// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Answer Reply later: one screen with every conversation on Reply later
// stacked, the newest message of each above a reply box. Write, press ⌘↵, and
// the reply is kept in Drafts and the conversation leaves Reply later, in one
// commit ("Answer and clear"), so one ⌘Z takes back both. Tab and ⇧Tab go from
// one reply box to the next; j and k from one conversation to the next when
// no box has the focus; Esc leaves. The rules are in answer-core.ts.
//
// A message is shown by the reader (mail-reader.ts), the same sanitizer and
// sealed frame as everywhere else: this screen adds no way for a message's
// HTML to reach the page. Subjects, names and addresses are textContent.
//
// A long stack stays light: the heads and the reply boxes are drawn at once,
// a message body (a frame) only when its conversation scrolls near the view.

import './answer.css';
import { el } from './chrome.ts';
import { t } from './i18n.ts';
import type { AppContext } from './ctx.ts';
import type { Command } from './commands.ts';
import type { StoredMessage } from './model.ts';
import type { Thread, ThreadMessage } from './thread.ts';
import { buildMessage, summarize, type Address, type ParsedMessage } from './mime.ts';
import { createReader, type ReaderEnv, type MessageAction, type Reader } from './mail-reader.ts';
import { myAddress, askFrom, replyDraft, editDraft, openComposer, type Draft } from './mail-compose.ts';
import { textButton, iconButton, icon, confirmDialog, count } from './mail-ui.ts';
import { answerStack, isAnswered, answeredCount, answerAndClear, replyBody, laterIds, type StackItem } from './answer-core.ts';

export interface AnswerEnv {
  ctx: AppContext;
  /** the element the screen covers (the mail view) */
  host: HTMLElement;
  threads(): Thread[];
  parse(m: StoredMessage): ParsedMessage;
  /** the reader's environment, without its actions */
  reader: Omit<ReaderEnv, 'act' | 'newestOnly'>;
  /** a reader action other than Reply (Forward, Export, Show source...) */
  act(what: MessageAction, item: ThreadMessage): void;
}

export interface Answer {
  isOpen(): boolean;
  open(): void;
  /** a key the app did not use while the screen is open; true when handled */
  key(e: KeyboardEvent): boolean;
  commands: Command[];
}

interface Row {
  item: StackItem;
  box: HTMLElement;
  body: HTMLElement;
  text: HTMLTextAreaElement;
  to: HTMLElement;
  all: HTMLButtonElement;
  reply: HTMLElement;
  done: HTMLElement;
  doneText: HTMLElement;
  edit: HTMLButtonElement;
  reader: Reader | null;
  /** the draft this screen saved for it (shown while it is in the file) */
  draftId: string;
  toggleAll(): void;
  openDraft(): void;
}

const who = (a: Address): string => a.name || a.addr;

export function mountAnswer(env: AnswerEnv): Answer {
  const { ctx } = env;
  const { store } = ctx;
  let rows: Row[] = [];
  let cur = 0;
  let back: HTMLElement | null = null;
  let io: IntersectionObserver | null = null;
  /** set while a reply box's own ⌘Z runs the file's Undo */
  let refocus = false;

  const screen = el('div', 'ma');
  screen.hidden = true;
  screen.setAttribute('role', 'region');
  screen.setAttribute('aria-label', t('Answer Reply later'));
  const head = el('header', 'ma-head');
  const title = el('h2', 'ma-title', t('Answer Reply later'));
  const progress = el('span', 'ma-progress');
  progress.setAttribute('role', 'status');
  const meter = el('div', 'ma-meter');
  const fill = el('div', 'ma-meter-fill');
  meter.append(fill);
  const hint = el('span', 'ma-hint', t('Tab next · ⌘↵ answer and clear · Esc leave'));
  const leave = textButton(t('Done'), () => close(), 'ma-leave');
  leave.title = t('Back to mail (Esc)');
  head.append(icon('later', 18), title, progress, meter, hint, leave);
  const scroll = el('div', 'ma-scroll');
  const stack = el('div', 'ma-stack');
  const end = el('div', 'ma-end');
  scroll.append(stack, end);
  screen.append(head, scroll);
  env.host.append(screen);

  const isOpen = () => !screen.hidden;

  // ─────────────────────────────────────────────── one conversation
  function draftFor(r: Row): Draft {
    const me = myAddress()?.addr ?? '';
    return replyDraft(env.parse(r.item.replyTo.msg), r.item.replyTo.msg, r.all.getAttribute('aria-pressed') === 'true', me, ctx.viewerTz());
  }

  function paintTo(r: Row) {
    let d: Draft | null;
    try { d = draftFor(r); } catch { d = null; }
    const list = d ? [...d.to, ...d.cc] : [];
    r.to.textContent = list.length ? t('To {people}', { people: list.map(who).join(', ') }) : '';
    r.text.setAttribute('aria-label', list.length ? t('Reply to {people}', { people: list.map(who).join(', ') }) : t('Reply'));
  }

  function build(item: StackItem, i: number, n: number): Row {
    const box = el('article', 'ma-item');
    box.tabIndex = -1;
    box.dataset.key = item.key;
    const top = el('div', 'ma-item-head');
    const subject = el('h3', 'ma-subject', item.replyTo.msg.sum.subject || t('(no subject)'));
    subject.id = `ma-s-${i}`;
    box.setAttribute('aria-labelledby', subject.id);
    const from = item.replyTo.msg.sum;
    const sender = el('span', 'ma-from', from.fromName ? `${from.fromName} <${from.from}>` : from.from || t('(no sender)'));
    const place = el('span', 'ma-n', t('{i} of {n}', { i: count(i + 1), n: count(n) }));
    top.append(place, subject, sender);
    if (item.shown.length > 1) top.append(el('span', 'ma-count', t('{n} messages', { n: count(item.shown.length) })));

    const body = el('div', 'ma-body');
    body.dataset.pending = '';

    const reply = el('div', 'ma-reply');
    const text = el('textarea', 'mv-input ma-text');
    text.rows = 4;
    text.placeholder = t('Write a reply…');
    const to = el('div', 'ma-to');
    const all = textButton(t('Reply all'), () => {
      all.setAttribute('aria-pressed', String(all.getAttribute('aria-pressed') !== 'true'));
      paintTo(r);
    }, 'ma-all');
    all.setAttribute('aria-pressed', 'false');
    const clear = textButton(t('Clear without replying'), () => answer(r, false), 'ma-clear');
    clear.title = t('Take it off Reply later, with no reply');
    const save = textButton(t('Answer and clear'), () => answer(r, true), 'mv-primary ma-save');
    save.title = t('Keep the reply in Drafts and take the conversation off Reply later (⌘↵)');
    const foot = el('div', 'ma-reply-foot');
    foot.append(to, el('span', 'ma-space'), all, clear, save);
    reply.append(text, foot);

    const done = el('div', 'ma-done');
    const doneText = el('span', 'ma-done-text');
    const edit = textButton(t('Edit draft'), () => {
      const m = findMsg(r.draftId);
      if (m) openComposer(ctx, editDraft(env.parse(m), m));
    }, 'ma-edit');
    done.append(icon('check', 15), doneText, edit);

    const r: Row = { item, box, body, text, to, all, reply, done, doneText, edit, reader: null, draftId: '', toggleAll: () => all.click(), openDraft: () => edit.click() };
    box.append(top, body, done, reply);

    // A box nothing was typed in has no undo of its own: there ⌘Z and ⇧⌘Z
    // are the file's, so the Undo the toast offers works where the focus
    // lands after Answer and clear (the next box).
    let typed = false;
    text.addEventListener('input', () => { typed = true; });
    text.addEventListener('keydown', (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); answer(r, true); return; }
      if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'z' && !typed) {
        e.preventDefault();
        refocus = !e.shiftKey;
        if (e.shiftKey) store.redo(); else store.undo();
        refocus = false;
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'Tab') { e.preventDefault(); goBox(rows.indexOf(r) + (e.shiftKey ? -1 : 1)); return; }
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); focusItem(rows.indexOf(r)); }
    });
    box.addEventListener('focusin', () => { cur = rows.indexOf(r); });
    paintTo(r);
    return r;
  }

  /** Draw a conversation's messages, once, through the reader. */
  function fill1(r: Row) {
    if (r.reader) return;
    const reader = createReader({
      ...env.reader,
      newestOnly: true,
      act: (what, item) => { if (what === 'reply') focusBox(rows.indexOf(r)); else env.act(what, item); },
    }, el('div'));
    r.reader = reader;
    reader.show(`answer:${r.item.key}`, r.item.shown);
    delete r.body.dataset.pending;
    r.body.replaceChildren(reader.root);
    io?.unobserve(r.body);
  }

  function findMsg(id: string): StoredMessage | null {
    if (!id) return null;
    for (const f of store.doc.folders) for (const m of f.messages) if (m.id === id) return m;
    return null;
  }

  /** Show each conversation answered or not, from the document as it is. */
  function paint() {
    const doc = store.doc;
    const n = rows.length;
    const waiting = laterIds(doc);
    const a = answeredCount(doc, rows.map((r) => r.item), waiting);
    for (const r of rows) {
      const yes = isAnswered(doc, r.item, waiting);
      r.box.dataset.answered = String(yes);
      r.reply.hidden = yes;
      r.done.hidden = !yes;
      // the id is kept when Undo takes the draft away: Redo brings it back
      const draft = findMsg(r.draftId);
      r.doneText.textContent = draft ? t('Answered. The reply is in Drafts.') : t('Off Reply later.');
      r.edit.hidden = !draft;
    }
    progress.textContent = t('{a} of {n} answered', { a: count(a), n: count(n) });
    fill.style.width = n ? `${(a / n) * 100}%` : '0%';
    end.replaceChildren();
    if (n && a === n) {
      end.append(el('p', 'ma-end-lead', t('Everything on Reply later is answered.')), textButton(t('Back to mail'), () => close(), 'mv-primary'));
    }
  }

  // ─────────────────────────────────────────────── answering
  function answer(r: Row, withReply: boolean) {
    if (isAnswered(store.doc, r.item)) return;
    if (withReply && !r.text.value.trim()) { r.text.focus(); ctx.toast(t('Write a reply first, or clear it without replying.')); return; }
    let draft: { raw: string; sum: ReturnType<typeof summarize> } | undefined;
    if (withReply) {
      const me = myAddress();
      if (!me) { askFrom(() => answer(r, true)); return; }
      const d = draftFor(r);
      const raw = buildMessage({
        from: me, to: d.to, cc: d.cc, subject: d.subject,
        text: replyBody(r.text.value, d.text),
        date: Date.now(), inReplyTo: d.inReplyTo, references: d.references,
      });
      draft = { raw, sum: summarize(raw) };
    }
    let id = '';
    store.commit((doc) => { id = answerAndClear(doc, r.item, Date.now(), draft); }, withReply ? t('Answer and clear') : t('Done with Reply later'));
    r.draftId = id;
    paint();
    ctx.toast(withReply ? t('Answered. The reply is in Drafts. Undo with ⌘Z.') : t('Taken off Reply later. Undo with ⌘Z.'));
    // on to the next one still waiting
    const i = rows.indexOf(r);
    const next = rows.findIndex((x, j) => j > i && !isAnswered(store.doc, x.item));
    const prev = rows.findIndex((x) => !isAnswered(store.doc, x.item));
    if (next >= 0) focusBox(next);
    else if (prev >= 0) focusBox(prev);
    else focusItem(i);
  }

  // ─────────────────────────────────────────────── moving
  const clamp = (i: number) => Math.max(0, Math.min(rows.length - 1, i));
  function show(i: number) {
    const r = rows[i];
    if (!r) return;
    cur = i;
    fill1(r);
    r.box.scrollIntoView({ block: 'nearest' });
  }
  function focusBox(i: number) {
    i = clamp(i);
    const r = rows[i];
    if (!r) return;
    show(i);
    if (r.reply.hidden) r.box.focus({ preventScroll: true }); else r.text.focus({ preventScroll: true });
    r.box.scrollIntoView({ block: 'nearest' });
  }
  function goBox(i: number) {
    if (!rows.length) return;
    focusBox(i);
  }
  function focusItem(i: number) {
    i = clamp(i);
    const r = rows[i];
    if (!r) return;
    show(i);
    r.box.focus({ preventScroll: true });
    r.box.scrollIntoView({ block: 'nearest' });
  }

  // ─────────────────────────────────────────────── open and leave
  function open() {
    const items = answerStack(env.threads());
    if (!items.length) { ctx.toast(t('Nothing is on Reply later. Press l on a conversation to put it there.')); return; }
    back = document.activeElement as HTMLElement | null;
    io?.disconnect();
    io = typeof IntersectionObserver === 'function'
      ? new IntersectionObserver((seen) => {
        for (const s of seen) {
          if (!s.isIntersecting) continue;
          const r = rows.find((x) => x.body === s.target);
          if (r) fill1(r);
        }
      }, { root: scroll, rootMargin: '600px 0px' })
      : null;
    for (const r of rows) r.reader?.dispose();        // asked again while it is open
    rows = items.map((it, i) => build(it, i, items.length));
    stack.replaceChildren(...rows.map((r) => r.box));
    screen.hidden = false;
    scroll.scrollTop = 0;
    for (const r of rows) { if (io) io.observe(r.body); else fill1(r); }
    paint();
    const first = rows.findIndex((r) => !isAnswered(store.doc, r.item));
    focusBox(first >= 0 ? first : 0);
  }

  function close(force = false) {
    if (!isOpen()) return;
    const waiting = rows.filter((r) => !isAnswered(store.doc, r.item) && r.text.value.trim()).length;
    if (waiting && !force) {
      confirmDialog(
        t('Leave without these replies?'),
        waiting === 1 ? t('One reply you wrote here is not saved. It will be lost.') : t('{n} replies you wrote here are not saved. They will be lost.', { n: count(waiting) }),
        t('Leave'), () => close(true), true,
      );
      return;
    }
    io?.disconnect();
    io = null;
    screen.hidden = true;
    stack.replaceChildren();
    end.replaceChildren();
    for (const r of rows) r.reader?.dispose();
    rows = [];
    if (back?.isConnected) back.focus({ preventScroll: true });
    back = null;
  }

  store.on((_doc, why) => {
    if (!isOpen() || why === 'saved') return;
    if (why === 'replace') { close(true); return; }
    const was = rows.map((r) => r.box.dataset.answered === 'true');
    paint();
    // ⌘Z in a box took an answer back: go to its box, where the reply still is
    if (why === 'undo' && refocus) {
      const i = rows.findIndex((r, j) => was[j] && r.box.dataset.answered === 'false');
      if (i >= 0) focusBox(i);
    }
  });

  function key(e: KeyboardEvent): boolean {
    const onButton = (e.target as Element | null)?.closest?.('button, summary, a, iframe');
    switch (e.key) {
      case 'Escape': close(); return true;
      case 'j': focusItem(cur + 1); return true;
      case 'k': focusItem(cur - 1); return true;
      case 'Tab':
        // from a reply box, Tab goes to the next one (the box handles it);
        // from a conversation or the page, too; a button keeps its own Tab
        if (onButton) return false;
        goBox(cur + (e.shiftKey ? -1 : e.target === rows[cur]?.box ? 0 : 1));
        return true;
      case 'Enter': case 'r': {
        if (onButton) return false;
        const r = rows[cur];
        // an answered one: Enter opens the draft it left
        if (r && r.reply.hidden && findMsg(r.draftId)) r.openDraft();
        else focusBox(cur);
        return true;
      }
      // the buttons under a reply box, from the keyboard: Tab in a box goes
      // to the next box, so these are keys on the conversation (Esc to it)
      case 'a': { const r = rows[cur]; if (r && !r.reply.hidden) r.toggleAll(); return true; }
      case 'e': { const r = rows[cur]; if (r) answer(r, false); return true; }
      case '?': ctx.commands.run('app.shortcuts'); return true;
    }
    return false;
  }

  const inMode = (id: string, label: () => string, shown: string, run: () => void): Command =>
    ({ id, group: 'write', label, shown, view: 'mail', enabled: isOpen, run });
  return {
    isOpen, open, key,
    commands: [
      { id: 'mail.answer-later', group: 'write', label: () => t('Answer everything on Reply later'), keys: ['L'], shown: '⇧L', view: 'mail', run: open },
      inMode('answer.next', () => t('Answer Reply later: next reply'), 'Tab', () => goBox(cur + 1)),
      inMode('answer.prev', () => t('Answer Reply later: previous reply'), '⇧Tab', () => goBox(cur - 1)),
      inMode('answer.save', () => t('Answer Reply later: answer and clear'), '⌘↵', () => { const r = rows[cur]; if (r) answer(r, true); }),
      inMode('answer.clear', () => t('Answer Reply later: clear without replying'), 'e', () => { const r = rows[cur]; if (r) answer(r, false); }),
      inMode('answer.all', () => t('Answer Reply later: reply to all or to the sender'), 'a', () => rows[cur]?.toggleAll()),
    ],
  };
}

/** The button at the top of the Reply later list. */
export function answerButton(run: () => void): HTMLButtonElement {
  const b = iconButton('reply', t('Answer everything on Reply later (⇧L)'), run, t('Answer all'));
  b.classList.add('ma-open');
  return b;
}
