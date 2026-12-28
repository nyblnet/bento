// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The inline comment composer — a card in the margin beside the selected text,
// where a new comment's first message is written.
//
// WHY NOT window.prompt(), which is what this replaced. prompt() blocks the
// page, hides the very words being commented on behind a modal, cannot carry
// the @-autocomplete every other comment box has (mentions.ts), and is simply
// suppressed in some embedded webviews — where "Comment" then did nothing at
// all. Word and Google Docs open a card in the margin, focused, beside the
// highlighted text; so does this.
//
// The rules that matter:
//  · NOTHING is written until Comment is pressed. Cancel (or Esc) leaves the
//    document and the undo stack exactly as they were — no empty thread.
//  · Posting is ONE commit (comments.ts postComment), so one ⌘Z removes it.
//  · Whether this copy may write, and whether the commented words are still
//    the words the author selected, is re-checked AT POST TIME, not only when
//    the card opened — a share role can arrive, and a peer can edit, meanwhile.
//  · The card is built with textContent only: the quote is document text.
//  · It lives in its OWN layer. comments.ts rebuilds its margin layer from
//    scratch on every commit and every reflow, which would destroy a focused
//    textarea mid-sentence. The layer carries the `t-cmt-layer` class, so
//    mentions.ts's @-autocomplete (which attaches to comment boxes inside
//    that class) works here unchanged.
//  · Below 700px there is no margin to speak of, so the card becomes a sheet
//    pinned to the bottom of the screen.

import './composer.css';
import { registerReady, type FeatureContext } from './features.ts';
import { t } from './i18n.ts';
import { setComposer, postComment, rangeFor, knownAuthor, setAuthorName, type CommentRequest } from './comments.ts';

const NARROW = 700;

interface Open {
  ctx: FeatureContext;
  req: CommentRequest;
  host: HTMLElement;
  card: HTMLElement;
  input: HTMLTextAreaElement;
  name: HTMLInputElement | null;
  post: HTMLButtonElement;
  obs: MutationObserver;
  /** the block's text as the anchor last knew it — to map edits through */
  seen: string;
  /** the anchored words were edited or deleted: posting now refuses */
  gone: boolean;
  off: () => void;
}
let open: Open | null = null;
let raf = 0;

const narrow = () => innerWidth < NARROW;

/** Close the card. `restore` puts the author's selection back in the text. */
function close(restore: boolean): void {
  const o = open;
  if (!o) return;
  open = null;
  o.obs.disconnect();
  o.off();
  o.host.remove();
  removeEventListener('resize', schedule);
  if (restore) {
    try {
      o.ctx.editor.host.focus({ preventScroll: true });
      o.ctx.editor.setCaret({ id: o.req.block, at: o.req.from, to: o.req.to });
    } catch { /* the block is gone; leave focus where it is */ }
  }
}

/**
 * Carry the pending anchor through an edit to its block — by the author, or
 * by a peer, while the card is open.
 *
 * The change is reduced to ONE region by the common prefix and suffix of the
 * old and new text: an edit wholly before the anchor shifts it, one wholly
 * after leaves it, and one that touches the anchored words themselves marks
 * it gone (Comment then refuses, keeping what was typed). That is the rule
 * marks follow (inline.ts shift), applied to a range the document does not
 * hold — the anchor is view state until it is posted. Several edits folded
 * into one notification can only widen the region, so the mapping errs
 * toward refusing, never toward commenting on different words.
 */
export function mapAnchor(oldText: string, newText: string, from: number, to: number):
    { from: number; to: number } | null {
  if (oldText === newText) return { from, to };
  let pre = 0;
  const max = Math.min(oldText.length, newText.length);
  while (pre < max && oldText.charCodeAt(pre) === newText.charCodeAt(pre)) pre++;
  let suf = 0;
  while (suf < max - pre && oldText.charCodeAt(oldText.length - 1 - suf) === newText.charCodeAt(newText.length - 1 - suf)) suf++;
  const oldEnd = oldText.length - suf, delta = newText.length - oldText.length;
  if (oldEnd <= from) return { from: from + delta, to: to + delta };   // wholly before
  if (pre >= to) return { from, to };                                  // wholly after
  return null;                                                         // touches the words
}

function follow(): void {
  const o = open;
  if (!o || o.gone) return;
  const blk = o.ctx.store.doc.body.find(b => b.id === o.req.block);
  if (!blk) { o.gone = true; return; }
  if (blk.text === o.seen) return;
  const m = mapAnchor(o.seen, blk.text, o.req.from, o.req.to);
  o.seen = blk.text;
  if (!m || blk.text.slice(m.from, m.to) !== o.req.quote) { o.gone = true; return; }
  o.req = { ...o.req, from: m.from, to: m.to };
}

function schedule(): void {
  cancelAnimationFrame(raf);
  raf = requestAnimationFrame(place);
}

/** Highlight the pending range and set the card beside its first line. */
function place(): void {
  const o = open;
  if (!o) return;
  const paper = o.ctx.editor.host;
  const wrap = paper.parentElement;
  for (const hl of Array.from(o.host.querySelectorAll('.t-cmt-hl'))) hl.remove();
  const sheet = narrow();
  o.host.classList.toggle('sheet', sheet);
  o.card.classList.toggle('sheet', sheet);
  // the sheet hangs off the viewport; the margin card off the page
  const parent = sheet ? document.body : wrap;
  if (parent && o.host.parentElement !== parent) parent.appendChild(o.host);
  if (sheet) { o.card.style.top = ''; return; }
  if (!wrap) return;
  const r = rangeFor(paper, o.req);
  const rects = r ? Array.from(r.getClientRects()).filter(x => x.width > 0 && x.height > 0) : [];
  const top0 = paper.getBoundingClientRect().top;
  const left0 = paper.getBoundingClientRect().left;
  for (const rect of rects) {
    const hl = document.createElement('div');
    hl.className = 't-cmt-hl on t-cmt-pending';
    hl.style.top = `${rect.top - top0}px`;
    hl.style.left = `${rect.left - left0}px`;
    hl.style.width = `${rect.width}px`;
    hl.style.height = `${rect.height}px`;
    o.host.prepend(hl);
  }
  let y = rects.length ? rects[0].top - top0 - 2 : 0;
  // The gutter is shared with footnote sidenotes (paginate.ts stacks them);
  // step below one beside the same line rather than covering it — the same
  // rule comments.ts's margin cards follow. Existing comment cards are left
  // to sit under this one: it is the card being worked on.
  const h = o.card.getBoundingClientRect().height;
  const notes = Array.from(wrap.querySelectorAll<HTMLElement>('.t-deco .sidenote'))
    .map(n => { const r = n.getBoundingClientRect(); return [r.top - top0, r.bottom - top0] as const; })
    .sort((a, b) => a[0] - b[0]);
  for (const [a, b] of notes) if (y < b && y + h > a) y = b + 8;
  o.card.style.top = `${Math.max(0, y)}px`;
}

function sync(): void {
  if (!open) return;
  const empty = !open.input.value.trim();
  open.post.disabled = empty;
  open.post.setAttribute('aria-disabled', String(empty));
}

function submit(): void {
  const o = open;
  if (!o) return;
  const text = o.input.value;
  if (!text.trim()) { o.input.focus(); return; }
  let who = knownAuthor();
  if (o.name) {
    const typed = o.name.value.trim();
    if (typed) { setAuthorName(typed); who = typed; }
  }
  follow();
  const res = o.gone ? 'moved' : postComment(o.ctx, o.req, who, text);
  if (res === 'ok') {
    // put the author back in the text, just after the words they commented on
    close(false);
    try {
      o.ctx.editor.host.focus({ preventScroll: true });
      o.ctx.editor.setCaret({ id: o.req.block, at: o.req.to });
    } catch { /* block gone — leave focus */ }
    return;
  }
  if (res === 'locked') {
    close(true);
    o.ctx.toast(t('This is a view-only copy — it follows the live session but can’t change the document.'));
    return;
  }
  if (res === 'moved') {
    // Keep the card and the words typed: nothing is lost silently. The author
    // can copy them, cancel, and select again.
    o.ctx.toast(t('The selected text has changed — select it again to comment.'));
    return;
  }
}

function openComposer(ctx: FeatureContext, req: CommentRequest): void {
  close(false);
  const host = document.createElement('div');
  // `t-cmt-layer`: positioned like the margin layer, and recognised by the
  // mention autocomplete as a comment box. Never captured by a save.
  host.className = 't-cmt-layer t-cmt-compose-host';
  host.setAttribute('data-bento-transient', '');

  const card = document.createElement('div');
  card.className = 't-cmt-card on t-cmt-composer';
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-label', t('New comment'));

  const head = document.createElement('div');
  head.className = 'who';
  const me = knownAuthor();
  head.textContent = me || t('New comment');
  card.append(head);

  const quote = document.createElement('div');
  quote.className = 'quote';
  quote.textContent = req.quote.length > 140 ? `${req.quote.slice(0, 140)}…` : req.quote;
  card.append(quote);

  let name: HTMLInputElement | null = null;
  if (!me) {
    // The name the comment is signed with. Asked here, in the card, instead
    // of in a second prompt(): self-asserted, remembered in this browser.
    name = document.createElement('input');
    name.type = 'text';
    name.className = 't-cmt-name';
    name.placeholder = t('Your name');
    name.setAttribute('aria-label', t('Your name'));
    name.autocomplete = 'name';
    name.maxLength = 80;
    card.append(name);
  }

  const acts = document.createElement('div');
  acts.className = 'acts';
  const input = document.createElement('textarea');
  input.rows = 3;
  input.placeholder = t('Add a comment…');
  input.setAttribute('aria-label', t('Add a comment…'));
  const btns = document.createElement('div');
  btns.className = 'btns';
  const post = document.createElement('button');
  post.type = 'button';
  post.className = 'primary';
  post.textContent = t('Comment');
  post.title = t('Comment (⌘↩)');
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.textContent = t('Cancel');
  btns.append(post, cancel);
  acts.append(input, btns);
  card.append(acts);
  host.append(card);

  post.addEventListener('click', e => { e.stopPropagation(); submit(); });
  cancel.addEventListener('click', e => { e.stopPropagation(); close(true); });
  input.addEventListener('input', sync);
  card.addEventListener('keydown', e => {
    // Never act mid-composition: an IME's Enter confirms a candidate, and its
    // Esc cancels one — neither is meant for this card.
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault(); e.stopPropagation(); submit();
    } else if (e.key === 'Escape') {
      // mentions.ts closes its own list first (capture phase, stopPropagation),
      // so an Esc that reaches here is meant for the card.
      e.preventDefault(); e.stopPropagation(); close(true);
    }
  });
  // keep clicks in the card from reaching the paper or the margin layer
  card.addEventListener('mousedown', e => e.stopPropagation());

  const obs = new MutationObserver(schedule);
  obs.observe(ctx.editor.host, { childList: true, subtree: true, characterData: true });
  const seen = ctx.store.doc.body.find(b => b.id === req.block)?.text ?? '';
  open = { ctx, req, host, card, input, name, post, obs, seen, gone: false, off: () => {} };
  // follow edits to the block while the card is open (a peer's, or the author's)
  open.off = ctx.store.on(() => { follow(); schedule(); });
  addEventListener('resize', schedule);
  sync();
  place();
  (name ?? input).focus({ preventScroll: true });
  if (!narrow()) card.scrollIntoView({ block: 'nearest' });
}

// A click elsewhere closes an EMPTY card. A card with words in it stays — a
// stray click must not throw away a half-written comment.
document.addEventListener('mousedown', e => {
  if (!open || open.card.contains(e.target as Node)) return;
  if ((e.target as Element | null)?.closest?.('.t-mention-pop')) return;
  if (!open.input.value.trim()) close(false);
}, true);

registerReady(ctx => {
  setComposer(openComposer);
  // A replaced document (a load, a template) has no business keeping a card
  // that points into the old one.
  let doc = ctx.store.doc;
  ctx.store.on(() => {
    if (ctx.store.doc.docId !== doc.docId) close(false);
    doc = ctx.store.doc;
    // Turning view-only while the card is open does NOT close it: the words
    // typed stay, and Comment refuses with the reason (postComment re-checks).
  });
  const w = window as unknown as { bento?: Record<string, unknown> };
  if (w.bento) w.bento.composer = { isOpen: () => !!open };
});
