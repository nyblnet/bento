// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The reader: the messages of one conversation, stacked, oldest first.
//
// A message is hostile input and this is where it is shown, so:
//
//   - HTML goes through sanitizeHtml and into frame.ts's sandboxed frame,
//     and NOWHERE else. Every other string from a message (names, addresses,
//     subjects, file names, the plain-text body) is set with textContent.
//   - nothing is fetched to show a message. Remote images load only after the
//     reader asks for them, for that message, while it is open. Never for a
//     sender: From is not authenticated, so anyone could use that choice.
//   - a link never opens by itself: the destination is shown first, with every
//     reason to hesitate, and the reader chooses.
//   - an attachment is offered as a file to save. It is never opened by
//     itself: attpreview.ts previews it only when asked, and only what its
//     bytes prove it to be (raster images, text, tables; never HTML or SVG).
//   - the sender's ADDRESS is always on screen. A display name is whatever the
//     sender typed.
//   - tracking images are never loaded, even with images allowed, and the
//     line that says so names who runs them when known (mail-privacy.ts).
//     List mail gets an Unsubscribe button; nothing is sent without a dialog.
//   - trimmed content (quotes.ts: the quoted history and signature at the
//     end) is folded behind one "•••" control, in the drawing only. Plain text
//     is folded here; HTML by the sanitizer, into a <details> that toggles
//     with no script inside the frame. The stored bytes never change.

import { el } from './chrome.ts';
import { t } from './i18n.ts';
import type { AppContext } from './ctx.ts';
import type { Folder, StoredMessage } from './model.ts';
import { bytesToBinary, binaryToBytes, type Address, type ParsedMessage, type Part } from './mime.ts';
import { sanitizeHtml, inspectLink, type SafeHtml } from './sanitize.ts';
import { messageFrame } from './frame.ts';
import { offlineEnabled, onOfflineSwitch, webActions } from './offline.ts';
import type { ThreadMessage } from './thread.ts';
import { attachmentStrip } from './attpreview.ts';
import { when } from './thread.ts';
import { icon, iconButton, textButton, openDialog, openMenu, fullDate, listDate, count } from './mail-ui.ts';
import { trustFor, trustBanner, showTrust, flagLink } from './trust-ui.ts';
import type { TrustReport } from './trust.ts';
import { listUnsubscribe } from './unsubscribe.ts';
import { trackerLine, showTrackers, unsubscribe, unsubscribeTip } from './mail-privacy.ts';
import { bodyLines, findTrim, foldByDefault, isForward, repeats, runsOf, LONG_QUOTE, type Trim } from './quotes.ts';
import { bodyText } from './search.ts';
import './quotes.css';

export type MessageAction = 'reply' | 'replyAll' | 'forward' | 'export' | 'source' | 'edit' | 'star';

export type MessageCard = (parsed: ParsedMessage, stored: StoredMessage, ctx: AppContext) => HTMLElement | null;

const cards: MessageCard[] = [];
/** Add a card shown between a message's notices and its body (an invitation, say). */
export function registerMessageCard(fn: MessageCard): void { cards.push(fn); }

export interface ReaderEnv {
  ctx: AppContext;
  parse(m: StoredMessage): ParsedMessage;
  /** how many messages in the file are from this address */
  fromCount(addr: string): number;
  /** another address this display name has been seen with, or '' */
  nameTwin(name: string, addr: string): string;
  /** the viewer's own address, or '' */
  me(): string;
  act(what: MessageAction, item: ThreadMessage): void;
  /** a mailto: link was chosen */
  mailto(href: string): void;
  folderName(f: Folder): string;
  /** the folder being looked at, '' when it is a label or a search */
  currentFolderId(): string;
  /** open only the newest message, unread or not (Answer Reply later) */
  newestOnly?: boolean;
}

export interface Reader {
  root: HTMLElement;
  /** show these messages (oldest first); `key` names the conversation */
  show(key: string, items: ThreadMessage[]): void;
  /** the message Reply and the other per-message actions apply to */
  focused(): ThreadMessage | null;
  /** done with it: stop listening for offline mode */
  dispose(): void;
  /** offer to unsubscribe from the focused message's list; false when it is not list mail */
  unsubscribe(): boolean;
  /** open this message of the conversation shown, focus it and scroll to it */
  reveal(id: string): void;
  /** show or fold the trimmed content of the focused message (or the newest
   *  open one that has some); false when no open message has any */
  toggleTrimmed(): boolean;
}

const CID_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
const CID_MAX = 2_000_000;
const TEXT_CAP = 300_000;

const who = (a: Address): string => (a.name ? `${a.name} <${a.addr}>` : a.addr);

/** A hue for an address, so the same sender keeps the same colour. Local arithmetic only. */
export function hue(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return h % 360;
}

export function initial(name: string, addr: string): string {
  const src = (name || addr).trim();
  for (const ch of src) if (/\p{L}|\p{N}/u.test(ch)) return ch.toUpperCase();
  return '?';
}

// ───────────────────────────────────────────────────────────── link check

/** Show where a link really goes, and let the reader decide. */
export function showLink(href: string, text: string, env: Pick<ReaderEnv, 'mailto'>): void {
  const rep = inspectLink(href, text);
  if (rep.scheme === 'mailto') { env.mailto(rep.url); return; }
  const body: HTMLElement[] = [];
  if (rep.url) {
    body.push(el('div', 'mv-link-lead', t('This link opens')));
    const host = el('div', 'mv-link-host', rep.shown || rep.host);
    body.push(host);
    if (rep.shown && rep.shown !== rep.host) body.push(el('div', 'mv-link-puny', rep.host));
    body.push(el('div', 'mv-link-url', rep.url));
  }
  const said = text.trim();
  if (rep.url && said && said !== rep.url && said.length <= 200) {
    const row = el('div', 'mv-link-said');
    row.append(el('span', 'mv-link-said-k', t('The message shows it as')), el('span', 'mv-link-said-v', said));
    body.push(row);
  }
  if (rep.warn.length) {
    const list = el('ul', 'mv-link-warns');
    for (const w of rep.warn) {
      const li = el('li', 'mv-link-warn');
      li.append(icon('warn', 15), el('span', '', t(w)));
      list.append(li);
    }
    body.push(list);
  }
  const web = rep.url ? webActions(rep.url, {
    label: t('Open'), kind: rep.warn.length ? undefined : 'primary',
    tip: t('Opens in a new tab. The site is not told where you came from.'),
  }, () => showLink(href, text, env)) : { note: [], actions: [] };
  body.push(...web.note);
  openDialog({
    title: rep.warn.length ? t('Check this link before you open it') : t('Open this link?'),
    cls: `mv-linkdlg${rep.warn.length ? ' mv-linkdlg-warn' : ''}`,
    body,
    actions: web.actions,
  });
}

// ─────────────────────────────────────────────────────────── plain text

const URL_RE = /https?:\/\/[^\s<>"]+/g;

/** Text with its URLs made into buttons. Text nodes only: nothing is parsed as markup. */
function linkify(line: string, into: HTMLElement, onLink: (href: string, text: string) => void): void {
  let last = 0;
  URL_RE.lastIndex = 0;
  for (let m = URL_RE.exec(line); m; m = URL_RE.exec(line)) {
    let url = m[0];
    // punctuation that ends a sentence is not part of the address
    while (url.length > 8 && /[.,;:!?)\]'>]/.test(url[url.length - 1])) url = url.slice(0, -1);
    if (m.index > last) into.append(line.slice(last, m.index));
    const b = el('button', 'mv-textlink', url);
    b.type = 'button';
    b.addEventListener('click', () => onLink(url, url));
    into.append(b);
    last = m.index + url.length;
    URL_RE.lastIndex = last;
  }
  if (last < line.length) into.append(line.slice(last));
}

function drawLines(lines: readonly string[], from: number, to: number, box: HTMLElement, onLink: (href: string, text: string) => void): void {
  let quote: HTMLElement | null = null;
  for (let i = from; i < to; i++) {
    const line = lines[i];
    const quoted = line.charCodeAt(0) === 62;      // '>'
    if (quoted && !quote) { quote = el('span', 'mv-quote'); box.append(quote); }
    if (!quoted) quote = null;
    const into = quote ?? box;
    linkify(line, into, onLink);
    if (i < to - 1) into.append('\n');
  }
}

const capped = (text: string) => (text.length > TEXT_CAP ? text.slice(0, TEXT_CAP) : text);

/** The trimmed-content control: "•••", named for a screen reader and a tooltip. */
function trimButton(folded: boolean, onToggle: () => void): HTMLButtonElement {
  const label = folded ? t('Show trimmed content') : t('Hide trimmed content');
  const b = textButton('•••', onToggle, 'mv-trim');
  b.setAttribute('aria-expanded', String(!folded));
  b.setAttribute('aria-label', label);
  b.title = `${label} (.)`;
  // Enter and Space press the button. The app's own Enter (open the
  // conversation under the cursor) must not take them first.
  b.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') e.stopPropagation(); });
  return b;
}

interface TextTrim { trim: Trim; folded: boolean; toggle: () => void }

function textBody(text: string, onLink: (href: string, text: string) => void, trim: TextTrim | null = null): HTMLElement {
  const box = el('div', 'mv-text');
  const lines = bodyLines(capped(text));
  if (!trim) drawLines(lines, 0, lines.length, box, onLink);
  else {
    let shown = trim.trim.start;
    while (shown > 0 && lines[shown - 1].trim() === '') shown--;
    drawLines(lines, 0, shown, box, onLink);
    box.append(trimButton(trim.folded, trim.toggle));
    if (!trim.folded) {
      const rest = el('div', 'mv-trimmed');
      rest.dataset.kind = trim.trim.kind;
      drawLines(lines, trim.trim.start, trim.trim.end, rest, onLink);
      box.append(rest);
    }
  }
  if (text.length > TEXT_CAP) box.append(el('div', 'mv-text-more', t('This message is very long. The rest is in Show source.')));
  return box;
}

// ───────────────────────────────────────────────────────────── the reader

/** `scroller` is the element the conversation scrolls in. */
export function createReader(env: ReaderEnv, scroller: HTMLElement): Reader {
  const root = el('div', 'mv-thread');
  let key = '';
  let sig = '';
  let items: ThreadMessage[] = [];
  /** a message someone else sent, which may carry a list's unsubscribe header */
  const listMail = (m: StoredMessage): boolean => !m.flags.draft && !(m.sum.from && m.sum.from === env.me());
  let focusedId = '';
  const expanded = new Set<string>();
  /** messages to draw ONCE with remote images, because the reader just asked.
   *  Spent by that drawing and never saved: any later redraw (a reply saved, a
   *  star, a fold) would fetch them again and tell the sender about it. There
   *  is no per-sender choice: anyone can write any address in From */
  const loadNext = new Set<string>();
  /** messages whose frame, as drawn now, may load remote images, and how to
   *  put one that may not in its place */
  const drawnRemote = new Map<string, () => void>();
  /** the "images were not loaded" notices on screen: what each says depends
   *  on offline mode, and it can change under them */
  const remoteNotices = new Map<string, () => void>();
  /** messages shown as plain text though they have HTML */
  const plain = new Set<string>();
  const nodes = new Map<string, HTMLElement>();
  /** the reader's own choice to show (true) or fold (false) a message's
   *  trimmed content; absent: the default (quotes.ts foldByDefault) */
  const trimChoice = new Map<string, boolean>();
  /** messages drawn with trimmed content, and whether it is folded now */
  const trimFolded = new Map<string, boolean>();

  function toggleTrim(id: string, refocus: boolean) {
    if (!trimFolded.has(id)) return;
    trimChoice.set(id, trimFolded.get(id)!);
    focusedId = id;
    redraw(id);
    if (refocus) (nodes.get(id)?.querySelector('.mv-trim') as HTMLElement | null)?.focus();
  }

  /** each message's five-word runs (quotes.ts runsOf), read once while its
   *  conversation is open */
  const runs = new Map<string, { raw: string; set: ReadonlySet<string> }>();
  /** The bodies of the messages before `id` in the conversation, as runs. */
  function earlierText(id: string): Array<ReadonlySet<string>> {
    const out: Array<ReadonlySet<string>> = [];
    for (const it of items) {
      if (it.msg.id === id) break;
      let hit = runs.get(it.msg.id);
      if (!hit || hit.raw !== it.msg.raw) {
        const q = env.parse(it.msg);
        hit = { raw: it.msg.raw, set: runsOf(q.text.trim() ? capped(q.text) : bodyText('', q.html)) };
        runs.set(it.msg.id, hit);
      }
      out.push(hit.set);
    }
    return out;
  }

  const onLink = (href: string, text: string) => showLink(href, text, env);

  function notice(kind: string, ico: string, text: string, actions: HTMLElement[] = [], tone = ''): HTMLElement {
    const row = el('div', `mv-notice ${tone}`.trim());
    row.dataset.kind = kind;
    row.append(icon(ico, 15), el('span', 'mv-notice-text', text), ...actions);
    return row;
  }

  function cidResolver(p: ParsedMessage): (cid: string) => string | null {
    const made = new Map<string, string | null>();
    const parts: Part[] = [...p.inline, ...p.attachments];
    return (cid) => {
      const want = cid.trim().replace(/^<|>$/g, '').toLowerCase();
      if (made.has(want)) return made.get(want)!;
      let out: string | null = null;
      const part = parts.find((x) => x.cid && x.cid.toLowerCase() === want);
      if (part && CID_TYPES.has(part.type) && part.bytes.length <= CID_MAX) {
        out = `data:${part.type};base64,${btoa(bytesToBinary(part.bytes))}`;
      }
      made.set(want, out);
      return out;
    };
  }

  function attachmentChips(p: ParsedMessage, shownInline: boolean): HTMLElement | null {
    // An inline part the body could not show is still a file the reader was sent.
    const hiddenInline = p.inline.filter((x) => !shownInline || !CID_TYPES.has(x.type) || x.bytes.length > CID_MAX);
    const list = [...p.attachments, ...hiddenInline];
    if (!list.length) return null;
    // a chip each; images, text and tables can be previewed (attpreview.ts)
    return attachmentStrip(env.ctx, list);
  }

  /** The frame cannot report a click, so its numbered links are opened here. */
  function linkList(links: SafeHtml['links'], trust: TrustReport | null = null): HTMLElement | null {
    if (!links.length) return null;
    const box = el('details', 'mv-links');
    box.open = links.length <= 5;
    box.append(el('summary', 'mv-links-title', links.length === 1 ? t('1 link in this message') : t('{n} links in this message', { n: count(links.length) })));
    const list = el('ol', 'mv-links-list');
    links.forEach(({ href, text }, index) => {
      const rep = inspectLink(href, text);
      const b = el('button', 'mv-link-item');
      b.type = 'button';
      b.title = t('Check where this goes before opening it');
      b.append(el('span', 'mv-link-item-text', text || rep.url), el('span', 'mv-link-item-host', rep.shown || rep.host));
      if (rep.warn.length) b.append(icon('warn', 14));
      flagLink(b, trust, index);
      b.addEventListener('click', () => onLink(href, text));
      const li = el('li', '');
      li.append(b);
      list.append(li);
    });
    box.append(list);
    return box;
  }

  function people(label: string, list: Address[]): HTMLElement {
    const row = el('div', 'mv-rcpt');
    row.append(el('span', 'mv-rcpt-k', label), el('span', 'mv-rcpt-v', list.map(who).join(', ')));
    return row;
  }

  function build(item: ThreadMessage): HTMLElement {
    const { msg, folder } = item;
    const open = expanded.has(msg.id);
    const card = el('article', 'mv-msg');
    card.dataset.id = msg.id;
    card.dataset.open = String(open);
    if (!msg.flags.seen && !msg.flags.draft) card.classList.add('mv-msg-unread');
    if (msg.id === focusedId && open) card.classList.add('mv-msg-focus');

    // ── header: who, to whom, when
    const head = el('header', 'mv-msg-head');
    const av = el('div', 'mv-avatar', initial(msg.sum.fromName, msg.sum.from));
    av.style.background = `hsl(${hue(msg.sum.from)} 42% 46%)`;
    const whoBox = el('div', 'mv-msg-who');
    const line = el('div', 'mv-from');
    if (msg.sum.fromName) line.append(el('span', 'mv-from-name', msg.sum.fromName));
    // The address is always shown: the name alone is whatever the sender typed.
    line.append(el('span', msg.sum.fromName ? 'mv-from-addr' : 'mv-from-name mv-from-bare', msg.sum.from ? (msg.sum.fromName ? `<${msg.sum.from}>` : msg.sum.from) : t('(no sender)')));
    if (msg.flags.draft) line.append(el('span', 'mv-pill mv-pill-draft', t('Draft')));
    else if (folder.id !== env.currentFolderId() && folder.role !== 'inbox') line.append(el('span', 'mv-pill', env.folderName(folder)));
    whoBox.append(line);
    const side = el('div', 'mv-msg-side');
    const tz = env.ctx.viewerTz();
    const date = el('time', 'mv-msg-date', open ? fullDate(when(msg), tz) : listDate(when(msg), tz, Date.now()));
    date.title = fullDate(when(msg), tz);
    side.append(date);
    head.append(av, whoBox, side);
    head.addEventListener('click', (e) => {
      if ((e.target as Element).closest('button')) return;
      // selecting an address must not fold the message
      if (String(getSelection() ?? '') !== '') return;
      if (open && items.length > 1) expanded.delete(msg.id); else expanded.add(msg.id);
      focusedId = msg.id;
      redraw(msg.id);
    });
    card.append(head);

    if (!open) {
      whoBox.append(el('div', 'mv-msg-snip', msg.sum.snippet));
      return card;
    }

    const p = env.parse(msg);
    if (p.to.length) whoBox.append(people(t('To'), p.to));
    if (p.cc.length) whoBox.append(people(t('Cc'), p.cc));
    if (p.bcc.length) whoBox.append(people(t('Bcc'), p.bcc));

    const list = listMail(msg) ? listUnsubscribe(p.headers) : null;
    if (list) {
      side.classList.add('mv-msg-side-list');
      const b = textButton(t('Unsubscribe'), () => unsubscribe(env.ctx, list), 'mv-unsub');
      b.title = `${unsubscribeTip(list)} (U)`;
      side.append(b);
    }
    if (msg.flags.draft) side.append(iconButton('edit', t('Edit draft'), () => env.act('edit', item)));
    else side.append(iconButton('reply', t('Reply (r)'), () => env.act('reply', item)));
    const more = iconButton('more', t('More'), () => openMenu(more, [
      { label: t('Reply'), icon: 'reply', run: () => env.act('reply', item) },
      { label: t('Reply all'), icon: 'replyall', run: () => env.act('replyAll', item) },
      { label: t('Forward'), icon: 'forward', run: () => env.act('forward', item) },
      { label: msg.flags.star ? t('Remove star') : t('Add star'), icon: 'star', run: () => env.act('star', item) },
      { label: t('Export .eml'), icon: 'download', tip: t('Save this message exactly as it was received'), run: () => env.act('export', item) },
      { label: t('Show source'), icon: 'code', run: () => env.act('source', item) },
      { label: t('Check sender'), icon: 'info', tip: t('What the receiving server reported, and why a message is marked'), run: () => showTrust(trust ?? trustOf(p, safe?.links ?? [])) },
    ]));
    side.append(more);

    // ── notices, each only when it is true
    const notices = el('div', 'mv-notices');
    const from = msg.sum.from;
    const mine = !!from && from === env.me();
    // Sender trust (trust.ts): local rules only; no banner for mine or a draft.
    const trustOf = (p2: ParsedMessage, links: SafeHtml['links']) => trustFor(env.ctx, p2, links, !!from && env.fromCount(from) <= 1, env.me());
    const reply = p.replyTo.filter((a) => a.addr && a.addr !== from);
    if (reply.length) {
      notices.append(notice('replyto', 'warn', t('Replies go to a different address: {address}', { address: reply.map((a) => a.addr).join(', ') }), [], 'mv-notice-warn'));
    }
    if (!mine && !msg.flags.draft && msg.sum.fromName && env.nameTwin(msg.sum.fromName, from)) {
      notices.append(notice('twin', 'warn', t('The name matches someone you know, but the address is different'), [], 'mv-notice-warn'));
    }
    if (!mine && !msg.flags.draft && from && env.fromCount(from) <= 1) {
      notices.append(notice('first', 'info', t('First message from this address')));
    }

    // ── the body
    const body = el('div', 'mv-body');
    const hasHtml = p.html.trim() !== '';
    const hasText = p.text.trim() !== '';
    const asText = !hasHtml || (hasText && plain.has(msg.id));
    let safe: SafeHtml | null = null;
    let trust: TrustReport | null = null;
    trimFolded.delete(msg.id);
    drawnRemote.delete(msg.id);
    remoteNotices.delete(msg.id);
    if (!asText) {
      // The frame's images are the browser's own loads: no fetch the kernel
      // could refuse, so offline mode is asked here.
      const remote = loadNext.delete(msg.id) && !offlineEnabled();
      // HTML history is always folded until asked: the frame cannot say what it shows
      const showTrim = trimChoice.get(msg.id) === true;
      const clean = (r: boolean) => sanitizeHtml(p.html, { remote: r, cid: cidResolver(p), trim: { label: t('Show trimmed content'), open: showTrim } });
      safe = clean(remote);
      if (safe.trimmed > 0) trimFolded.set(msg.id, !showTrim);
      const remoteNotice = (blocked: number): HTMLElement => {
        const tip = t('Images load straight from the sender’s server, which then learns your network address and when you opened this.');
        const once = textButton(t('Load for this message'), () => {
          if (offlineEnabled()) return;
          loadNext.add(msg.id);
          redraw(msg.id);
        }, 'mv-notice-btn');
        const text = blocked === 1
          ? t('1 remote image was not loaded')
          : t('{n} remote images were not loaded', { n: count(blocked) });
        const row = notice('remote', 'image', text, [once]);
        const paint = () => {
          const off = offlineEnabled();
          row.querySelector('.mv-notice-text')!.textContent = off ? `${text}. ${t('Offline mode is on, so remote images stay off.')}` : text;
          // aria-disabled, not disabled: a disabled button cannot keep the focus
          once.setAttribute('aria-disabled', String(off));
          once.title = off ? t('Offline mode is on: nothing is loaded from the internet') : tip;
        };
        paint();
        remoteNotices.set(msg.id, paint);
        return row;
      };
      if (safe.blocked > 0) notices.append(remoteNotice(safe.blocked));
      if (safe.trackers > 0) {
        const { found, trackers } = safe;
        const details = textButton(t('Details'), () => showTrackers(found, trackers), 'mv-notice-btn');
        details.title = t('Which trackers, and why');
        notices.append(notice('trackers', 'info', trackerLine(found, trackers), [details]));
      }
      const frame = messageFrame(safe, remote);
      body.append(frame);
      // Only the frame is changed: a note half typed on the card stays.
      if (remote) drawnRemote.set(msg.id, () => {
        drawnRemote.delete(msg.id);
        const bare = clean(false);
        frame.replaceWith(messageFrame(bare, false));
        if (bare.blocked > 0) notices.prepend(remoteNotice(bare.blocked));
      });
      trust = mine || msg.flags.draft ? null : trustOf(p, safe.links);
      const links = linkList(safe.links, trust);
      if (links) body.append(links);
    } else if (hasText) {
      const trim = findTrim(bodyLines(capped(p.text)), { forward: isForward(msg.sum.subject) });
      let tt: TextTrim | null = null;
      if (trim) {
        const choice = trimChoice.get(msg.id);
        let folded: boolean;
        if (choice !== undefined) folded = !choice;
        else {
          const lines = bodyLines(capped(p.text));
          const earlier = trim.kind === 'quote' && trim.hidden < LONG_QUOTE ? earlierText(msg.id) : [];
          folded = foldByDefault(trim, earlier.length > 0 && repeats(lines.slice(trim.start, trim.end).join('\n'), earlier));
        }
        trimFolded.set(msg.id, folded);
        tt = { trim, folded, toggle: () => toggleTrim(msg.id, true) };
      }
      body.append(textBody(p.text, onLink, tt));
    } else {
      body.append(el('div', 'mv-text mv-text-none', t('This message has no text.')));
    }
    // shown as plain text by choice: the formatted part's links still count
    if (asText && !mine && !msg.flags.draft) trust = trustOf(p, hasHtml ? sanitizeHtml(p.html, { remote: false }).links : []);
    const banner = trust ? trustBanner(trust) : null;
    if (banner) card.append(banner);
    card.append(notices);

    for (const fn of cards) {
      let made: HTMLElement | null = null;
      try { made = fn(p, msg, env.ctx); } catch (e) { console.warn('bento/mail: a message card failed', e); }
      if (made) card.append(made);
    }

    const atts = attachmentChips(p, !asText);
    card.append(body);
    if (atts) card.append(atts);

    const htmlTrim = !asText && trimFolded.has(msg.id);
    if ((hasHtml && hasText) || htmlTrim) {
      const foot = el('div', 'mv-msg-foot');
      if (htmlTrim) {
        // the same choice as the "•••" inside the frame, from outside it
        const folded = trimFolded.get(msg.id)!;
        const b = textButton(folded ? t('Show trimmed content') : t('Hide trimmed content'), () => toggleTrim(msg.id, false), 'mv-plain-toggle mv-trim-html');
        b.setAttribute('aria-expanded', String(!folded));
        b.title = `${b.textContent} (.)`;
        foot.append(b);
      }
      if (hasHtml && hasText) {
        const toggle = textButton(asText ? t('Show formatted message') : t('Show plain text'), () => {
          if (plain.has(msg.id)) plain.delete(msg.id); else plain.add(msg.id);
          redraw(msg.id);
        }, 'mv-plain-toggle');
        foot.append(toggle);
      }
      card.append(foot);
    }
    return card;
  }

  function redraw(id: string) {
    const item = items.find((it) => it.msg.id === id);
    const old = nodes.get(id);
    if (!item || !old) return;
    // one focus ring at a time
    for (const n of nodes.values()) n.classList.remove('mv-msg-focus');
    const made = build(item);
    nodes.set(id, made);
    old.replaceWith(made);
  }

  // The switch goes on: a frame drawn with remote images is drawn again without
  // them, which also stops the ones still on their way. It goes off: nothing is
  // loaded until it is asked for again.
  const dispose = onOfflineSwitch((on) => {
    if (on) for (const bare of [...drawnRemote.values()]) bare();
    for (const paint of remoteNotices.values()) paint();
  });

  const signature = (list: ThreadMessage[]) => `${env.ctx.viewerTz()}|${env.currentFolderId()}|` +
    list.map((it) => `${it.msg.id}:${it.folder.id}:${it.msg.raw.length}:${it.msg.flags.star ? 1 : 0}${it.msg.flags.draft ? 1 : 0}`).join(',');

  return {
    root,
    dispose,
    show(nextKey, next) {
      const fresh = nextKey !== key;
      if (fresh) {
        key = nextKey;
        expanded.clear();
        plain.clear();
        trimChoice.clear();
        runs.clear();
        // open what has not been read, and always the newest
        if (!env.newestOnly) for (const it of next) if (!it.msg.flags.seen && !it.msg.flags.draft) expanded.add(it.msg.id);
        if (next.length) expanded.add(next[next.length - 1].msg.id);
        focusedId = next.length ? next[next.length - 1].msg.id : '';
      } else {
        // a message that arrived in the open conversation opens with it
        const known = new Set(items.map((it) => it.msg.id));
        for (const it of next) if (!known.has(it.msg.id)) expanded.add(it.msg.id);
        if (!next.some((it) => it.msg.id === focusedId)) focusedId = next.length ? next[next.length - 1].msg.id : '';
      }
      const s = signature(next);
      items = next;
      if (!fresh && s === sig) return;
      sig = s;
      drawnRemote.clear();
      remoteNotices.clear();
      const top = fresh ? 0 : scroller.scrollTop;
      nodes.clear();
      const made = next.map((it) => { const n = build(it); nodes.set(it.msg.id, n); return n; });
      root.replaceChildren(...made);
      scroller.scrollTop = top;
      if (fresh && made.length > 1) {
        // start at the first message that is open
        const first = made.find((n) => n.dataset.open === 'true');
        if (first && first !== made[0]) scroller.scrollTop = Math.max(0, first.offsetTop - scroller.offsetTop - 12);
      }
    },
    focused() {
      return items.find((it) => it.msg.id === focusedId) ?? items[items.length - 1] ?? null;
    },
    unsubscribe() {
      const it = items.find((x) => x.msg.id === focusedId) ?? items[items.length - 1];
      if (!it || !listMail(it.msg)) return false;
      const list = listUnsubscribe(env.parse(it.msg).headers);
      if (!list) return false;
      unsubscribe(env.ctx, list);
      return true;
    },
    reveal(id) {
      if (!items.some((it) => it.msg.id === id)) return;
      expanded.add(id);
      focusedId = id;
      redraw(id);
      const node = nodes.get(id);
      if (node) {
        node.classList.add('mv-msg-focus');
        scroller.scrollTop = Math.max(0, node.offsetTop - scroller.offsetTop - 12);
      }
    },
    toggleTrimmed() {
      const open = (id: string) => expanded.has(id) && trimFolded.has(id);
      let id = open(focusedId) ? focusedId : '';
      for (let i = items.length - 1; i >= 0 && !id; i--) if (open(items[i].msg.id)) id = items[i].msg.id;
      if (!id) return false;
      const btn = nodes.get(id)?.querySelector('.mv-trim');
      toggleTrim(id, !!btn && document.activeElement === btn);
      nodes.get(id)?.querySelector('.mv-trim, .mv-trim-html')?.scrollIntoView({ block: 'nearest' });
      return true;
    },
  };
}

// ───────────────────────────────────────────────────────────── the source

/** The message exactly as stored, as text, with a way to save it. */
export function showSource(msg: StoredMessage, onExport: () => void): void {
  const CAP = 400_000;
  const bytes = binaryToBytes(msg.raw.length > CAP ? msg.raw.slice(0, CAP) : msg.raw);
  const pre = el('pre', 'mv-source', new TextDecoder('utf-8').decode(bytes));
  pre.tabIndex = 0;
  const body: HTMLElement[] = [pre];
  if (msg.raw.length > CAP) body.push(el('p', 'mv-dialog-text', t('Only the beginning is shown. Export the .eml file for all of it.')));
  openDialog({
    title: t('Message source'), cls: 'mv-sourcedlg', body, cancel: t('Close'),
    actions: [{ label: t('Export .eml'), run: () => { onExport(); return false; } }],
  });
}
