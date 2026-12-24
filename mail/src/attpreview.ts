// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Attachments in the reader: the strip under a message, small pictures of its
// images, and a preview that opens over the mailbox (Space or a click on an
// attachment, ← and → between them, Esc closes, Save keeps the file).
//
// What a preview may do, and what it never does (the bytes decide what an
// attachment is, attsniff.ts):
//
//   - an IMAGE is a raster format only (PNG, JPEG, GIF, WebP, AVIF, BMP),
//     shown by an <img> from a blob: URL made with the SNIFFED type. A raster
//     image runs nothing and fetches nothing. Every URL made for a preview is
//     revoked when the preview moves on or closes. Thumbnails are drawn into a
//     <canvas> from createImageBitmap, so they hold no URL at all.
//   - TEXT, CSV, JSON and code are textContent: a <pre>, or a table built from
//     text nodes. Capped, so a 2 GB log cannot stall the page.
//   - SVG is shown as its source text, never drawn.
//   - HTML is never rendered, not even in the sealed frame: it can only be
//     saved. Bytes that claim to be an image or a PDF but are not are refused.
//   - a PDF is not drawn inside the app. Chromium shows a PDF only in an
//     UNsandboxed frame (a sandboxed one, even with allow-same-origin, gets no
//     viewer), and an unsandboxed blob: frame is the app's own origin. So the
//     reader is offered the browser's own viewer in a new tab, after a
//     question, with noopener: the tab cannot reach back into the mailbox.
//   - a large file, or a picture with a huge or unreadable pixel count, is
//     decoded only when the reader asks. Thumbnails, which nobody asked for,
//     have a lower bound and are decoded one at a time.
//   - every file name is shown as text with its direction overrides removed,
//     and cut in the middle so the real extension stays in view.
//
// Nothing here makes a network request.

import { el } from './chrome.ts';
import { t } from './i18n.ts';
import type { AppContext } from './ctx.ts';
import type { Command } from './commands.ts';
import { bytesToBinary, binaryToBytes, type Part } from './mime.ts';
import { icon, iconButton, textButton, openDialog, confirmDialog, byteSize, count, download, safeName, exportOut, type Dialog } from './mail-ui.ts';
import './attpreview.css';
import { classify, decodeText, parseCsv, plainName, shownName, splitName, type Verdict } from './attsniff.ts';

/** At most this many thumbnails per message. */
const THUMBS = 8;
/** No thumbnail for an image larger than this. */
const THUMB_BYTES = 8_000_000;
/** Nor for one with more pixels: a thumbnail is decoded without being asked for. */
const THUMB_PIXELS = 25_000_000;
const THUMB_W = 48, THUMB_H = 36;

interface Item {
  part: Part;
  /** shown: plain and cut */
  name: string;
  /** saved under */
  file: string;
  verdict: Verdict;
}

interface Live {
  ctx: AppContext;
  items: Item[];
  i: number;
  dlg: Dialog;
  stage: HTMLElement;
  title: HTMLElement;
  counter: HTMLElement;
  meta: HTMLElement;
  prev: HTMLButtonElement;
  next: HTMLButtonElement;
  zoom: HTMLButtonElement;
  urls: Set<string>;
  actual: boolean;
  /** large images the reader asked to see */
  asked: Set<number>;
}

let live: Live | null = null;
/** the items and position behind each previewable chip */
const chips = new WeakMap<Element, { ctx: AppContext; items: Item[]; i: number }>();

const kindLabel = (v: Verdict): string => ({
  image: t('Image'), text: t('Text'), table: t('Table'), pdf: t('PDF document'), none: t('File'),
})[v.kind];

/** Put a file name in `box`, as text, its end always in view. */
function fillName(box: HTMLElement, name: string): void {
  const [stem, end] = splitName(name);
  box.replaceChildren(el('span', 'mv-name-stem', stem), el('span', 'mv-name-end', end));
}

/** Save one attachment: checked on the way out (outgoing.ts), and handed over
 *  as opaque bytes whatever the message calls them, so the browser is never
 *  asked to display it. The reader's chips, the preview and the Files view all
 *  save through here. */
export function saveAttachment(ctx: AppContext, name: string, bytes: Uint8Array): void {
  const out = exportOut(ctx, { name, content: bytesToBinary(bytes) }, 'attachment');
  if (out) download(binaryToBytes(out.content), out.name, 'application/octet-stream');
}
const save = (ctx: AppContext, it: Item): void => saveAttachment(ctx, it.file, it.part.bytes);

// ─────────────────────────────────────────────────────────────── commands

let registered = false;

/** The preview's keys, as commands (commands.ts), so the ? sheet lists them. */
export function registerAttachmentCommands(ctx: AppContext): void {
  if (registered && ctx.commands.get('mail.att-preview')) return;
  registered = true;
  const focusedChip = () => {
    const a = document.activeElement;
    return a instanceof HTMLElement && a.classList.contains('mv-att') ? chips.get(a) : undefined;
  };
  const cmd = (id: string, label: () => string, keys: string[], enabled: () => boolean, run: () => void): Command =>
    ({ id, group: 'go', label, keys, view: 'mail', enabled, run });
  ctx.commands.add(
    cmd('mail.att-preview', () => t('Preview the focused attachment'), [' '], () => !live && !!focusedChip(), () => {
      const c = focusedChip();
      if (c) openPreview(c.ctx, c.items, c.i);
    }),
    // These run from the open preview (it keeps every key while it is open).
    cmd('mail.att-next', () => t('Next attachment, in a preview'), ['ArrowRight'], () => !!live && live.items.length > 1, () => step(1)),
    cmd('mail.att-prev', () => t('Previous attachment, in a preview'), ['ArrowLeft'], () => !!live && live.items.length > 1, () => step(-1)),
  );
}

/** The preview that is open, for scripting and the rigs: '' when none. */
export const previewing = (): string => (live ? live.items[live.i].name : '');

// ────────────────────────────────────────────────────────────── the strip

/** The attachments under a message: a chip each, with a thumbnail for images. */
export function attachmentStrip(ctx: AppContext, parts: Part[]): HTMLElement {
  registerAttachmentCommands(ctx);
  const row = el('div', 'mv-atts');
  const items: Item[] = parts.map((part, i) => {
    const fallback = t('attachment {n}', { n: i + 1 });
    const plain = plainName(part.filename);
    return {
      part,
      name: shownName(plain) || fallback,
      file: safeName(plain, fallback),
      verdict: classify(part.type, plain, part.bytes),
    };
  });
  let thumbs = 0;
  items.forEach((it, i) => {
    const v = it.verdict;
    const chip = el('button', 'mv-att');
    chip.type = 'button';
    chip.dataset.kind = v.kind;
    const name = el('span', 'mv-att-name');
    fillName(name, it.name);
    const size = el('span', 'mv-att-size', byteSize(it.part.bytes.length));
    if (v.kind === 'none') {
      // Nothing to show: the chip saves, as it always has.
      if (v.why === 'html' || v.why === 'mismatch') chip.dataset.refused = v.why;
      chip.title = v.why === 'mismatch' || (v.why === 'html' && claimsPicture(it))
        ? t('Save {name}. Not previewed: it is not the kind of file it claims to be.', { name: it.name })
        : t('Save {name}', { name: it.name });
      chip.append(icon(chip.dataset.refused ? 'warn' : 'clip', 14), name, size, icon('download', 14));
      chip.addEventListener('click', () => save(ctx, it));
      row.append(chip);
      return;
    }
    chip.title = t('Preview {name} (Space)', { name: it.name });
    chip.setAttribute('aria-label', t('Preview {name}', { name: it.name }));
    let lead: Element = icon(v.kind === 'image' ? 'image' : 'clip', 14);
    if (v.kind === 'image' && !v.big && it.part.bytes.length <= THUMB_BYTES && v.width * v.height <= THUMB_PIXELS && thumbs < THUMBS && typeof createImageBitmap === 'function') {
      thumbs++;
      lead = thumbnail(it);
      chip.classList.add('mv-att-thumbed');
    }
    chip.append(lead, name, size);
    chip.addEventListener('click', () => openPreview(ctx, items, i));
    chips.set(chip, { ctx, items, i });
    const saveBtn = iconButton('download', t('Save {name}', { name: it.name }), () => save(ctx, it));
    saveBtn.classList.add('mv-att-save');
    const group = el('span', 'mv-att-group');
    group.append(chip, saveBtn);
    row.append(group);
  });
  return row;
}

const claimsPicture = (it: Item): boolean => /^image\//i.test(it.part.type) || /\.(png|jpe?g|gif|webp|avif|bmp)$/i.test(plainName(it.part.filename));

/** Thumbnails are decoded one after another: together, a message of small files
 *  could ask for more than a gigabyte of pixels at once. */
let thumbQueue: Promise<void> = Promise.resolve();

/** A small picture, decoded only once the chip is on screen. No URL is made. */
function thumbnail(it: Item): HTMLCanvasElement {
  const c = el('canvas', 'mv-att-thumb');
  const dpr = Math.min(2, Math.max(1, globalThis.devicePixelRatio || 1));
  c.width = THUMB_W * dpr;
  c.height = THUMB_H * dpr;
  c.setAttribute('aria-hidden', 'true');
  const draw = async () => {
    if (!c.isConnected) return;               // the reader has moved on
    try {
      const bmp = await createImageBitmap(new Blob([it.part.bytes as BlobPart], { type: it.verdict.mime }));
      const g = c.getContext('2d');
      if (g) {
        // cover: fill the box, crop what is over
        const s = Math.max(c.width / bmp.width, c.height / bmp.height);
        const w = bmp.width * s, h = bmp.height * s;
        g.drawImage(bmp, (c.width - w) / 2, (c.height - h) / 2, w, h);
        c.dataset.drawn = 'true';
      }
      bmp.close();
    } catch {
      c.dataset.drawn = 'failed';
    }
  };
  if (typeof IntersectionObserver === 'function') {
    const io = new IntersectionObserver((seen) => {
      if (seen.some((e) => e.isIntersecting)) { io.disconnect(); thumbQueue = thumbQueue.then(draw); }
    });
    // observe once it is in the document
    queueMicrotask(() => io.observe(c));
  } else {
    thumbQueue = thumbQueue.then(draw);
  }
  return c;
}

// ───────────────────────────────────────────────────────────── the preview

function step(by: number): void {
  if (!live || live.items.length < 2) return;
  live.i = (live.i + by + live.items.length) % live.items.length;
  render();
}

function revokeAll(l: Live): void {
  for (const u of l.urls) URL.revokeObjectURL(u);
  l.urls.clear();
}

export function openPreview(ctx: AppContext, items: Item[], i: number): void {
  if (live) { live.items = items; live.i = i; render(); return; }
  const title = el('span', 'mv-attp-name');
  const counter = el('span', 'mv-attp-count');
  const meta = el('span', 'mv-attp-meta');
  const prev = iconButton('back', t('Previous attachment (←)'), () => step(-1));
  prev.classList.add('mv-attp-prev');
  const next = iconButton('back', t('Next attachment (→)'), () => step(1));
  next.classList.add('mv-attp-next');
  const zoom = textButton(t('Actual size'), () => {
    if (!live) return;
    live.actual = !live.actual;
    paintZoom();
  }, 'mv-attp-zoom');
  const bar = el('div', 'mv-attp-bar');
  const info = el('div', 'mv-attp-info');
  info.append(title, meta);
  bar.append(prev, counter, next, info, zoom);
  const stage = el('div', 'mv-attp-stage');
  stage.tabIndex = 0;
  stage.dataset.autofocus = '';
  const dlg = openDialog({
    title: t('Attachment preview'),
    cls: 'mv-attp',
    body: [bar, stage],
    cancel: t('Close'),
    actions: [{ label: t('Save'), tip: t('Save this file'), run: () => { if (live) save(live.ctx, live.items[live.i]); return false; } }],
    onClose: () => {
      if (!live) return;
      revokeAll(live);
      live = null;
    },
  });
  // a press on the title or a margin keeps the focus, and so the keys, in here
  dlg.box.tabIndex = -1;
  dlg.box.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const id = e.key === 'ArrowRight' ? 'mail.att-next' : e.key === 'ArrowLeft' ? 'mail.att-prev' : '';
    if (!id) return;
    e.preventDefault();
    e.stopPropagation();
    ctx.commands.run(id);
  });
  live = { ctx, items, i, dlg, stage, title, counter, meta, prev, next, zoom, urls: new Set(), actual: false, asked: new Set() };
  render();
}

function paintZoom(): void {
  if (!live) return;
  live.stage.classList.toggle('mv-attp-actual', live.actual);
  live.zoom.textContent = live.actual ? t('Fit to window') : t('Actual size');
  live.zoom.setAttribute('aria-pressed', String(live.actual));
}

function note(ico: string, text: string, ...actions: HTMLElement[]): HTMLElement {
  const box = el('div', 'mv-attp-note');
  box.append(icon(ico, 28), el('p', 'mv-attp-note-text', text));
  if (actions.length) {
    const row = el('div', 'mv-attp-note-actions');
    row.append(...actions);
    box.append(row);
  }
  return box;
}

function render(): void {
  const l = live;
  if (!l) return;
  revokeAll(l);
  const it = l.items[l.i];
  const v = it.verdict;
  fillName(l.title, it.name);
  l.title.title = it.name;
  l.counter.textContent = t('{n} of {m}', { n: count(l.i + 1), m: count(l.items.length) });
  const many = l.items.length > 1;
  l.prev.hidden = l.next.hidden = l.counter.hidden = !many;
  l.meta.textContent = `${kindLabel(v)} · ${byteSize(it.part.bytes.length)}`;
  l.zoom.hidden = true;
  l.stage.className = 'mv-attp-stage';
  l.stage.dataset.kind = v.kind;
  delete l.stage.dataset.waiting;
  delete l.stage.dataset.ready;
  l.stage.replaceChildren();
  // a button that was pressed may be gone with it: keep the keys in the preview
  if (!l.dlg.box.contains(document.activeElement)) l.stage.focus();
  l.stage.scrollTop = 0;
  l.stage.scrollLeft = 0;

  if (v.kind === 'image') return showImage(l, it);
  if (v.kind === 'text') {
    const { text, cut } = decodeText(it.part.bytes, it.part.params.charset ?? '');
    l.stage.append(el('pre', 'mv-attp-text', text));
    if (cut) l.stage.append(el('p', 'mv-attp-cut', t('Only the beginning is shown. Save the file for all of it.')));
    return;
  }
  if (v.kind === 'table') {
    const { text, cut: cutText } = decodeText(it.part.bytes, it.part.params.charset ?? '');
    const { rows, cut } = parseCsv(text);
    const table = el('table', 'mv-attp-table');
    const body = el('tbody');
    rows.forEach((cells, r) => {
      const tr = el('tr');
      for (const c of cells) tr.append(el(r === 0 ? 'th' : 'td', '', c));
      body.append(tr);
    });
    table.append(body);
    l.stage.append(table);
    if (cut || cutText) l.stage.append(el('p', 'mv-attp-cut', t('Only part of this table is shown. Save the file for all of it.')));
    return;
  }
  if (v.kind === 'pdf') {
    const open = textButton(t('Open in a new tab'), () => openPdf(l.ctx, it), 'mv-primary');
    l.stage.append(note('drafts', t('PDF documents are not drawn inside the mailbox. Your browser’s own viewer can open it in a new tab, which cannot reach back into this file.'), open));
    return;
  }
  const why = v.why === 'mismatch' || (v.why === 'html' && claimsPicture(it))
    ? t('Not shown: this file is not the kind of file it claims to be.')
    : v.why === 'html'
      ? t('Web pages are never shown here: a page can run code. You can save it.')
      : t('There is no preview for this kind of file. You can save it.');
  l.stage.append(note('warn', why));
}

function showImage(l: Live, it: Item): void {
  const v = it.verdict;
  if (v.big && !l.asked.has(l.i)) {
    const size = v.width && v.height
      ? t('This picture is {size} and {w} × {h} pixels. Showing it can slow this page down.', { size: byteSize(it.part.bytes.length), w: count(v.width), h: count(v.height) })
      : t('This picture is {size}. Showing it can slow this page down.', { size: byteSize(it.part.bytes.length) });
    const go = textButton(t('Show it'), () => { l.asked.add(l.i); render(); }, 'mv-primary');
    l.stage.append(note('image', size, go));
    l.stage.dataset.waiting = 'size';
    return;
  }
  l.zoom.hidden = false;
  paintZoom();
  const url = URL.createObjectURL(new Blob([it.part.bytes as BlobPart], { type: v.mime }));
  l.urls.add(url);
  const img = el('img', 'mv-attp-img');
  img.alt = it.name;
  img.decoding = 'async';
  img.draggable = false;
  img.referrerPolicy = 'no-referrer';
  const shownAt = l.i;
  img.addEventListener('load', () => {
    if (live !== l || l.i !== shownAt) return;
    l.meta.textContent = `${kindLabel(v)} · ${count(img.naturalWidth)} × ${count(img.naturalHeight)} · ${byteSize(it.part.bytes.length)}`;
    l.stage.dataset.ready = 'true';
  });
  img.addEventListener('error', () => {
    if (live !== l || l.i !== shownAt) return;
    img.remove();
    l.zoom.hidden = true;
    l.stage.append(note('warn', t('This picture could not be shown. It may be damaged.')));
  });
  img.src = url;
  l.stage.append(img);
}

function openPdf(ctx: AppContext, it: Item): void {
  confirmDialog(t('Open this PDF in a new tab?'),
    t('Your browser shows it with its own viewer. The new tab cannot reach back into this mailbox, and the file is not uploaded anywhere.'),
    t('Open'), () => {
      // it leaves the page, so it is checked like a save (outgoing.ts)
      const out = exportOut(ctx, { name: it.file, content: bytesToBinary(it.part.bytes) }, 'attachment');
      if (!out) return;
      const url = URL.createObjectURL(new Blob([binaryToBytes(out.content) as BlobPart], { type: 'application/pdf' }));
      window.open(url, '_blank', 'noopener,noreferrer');
      // the new tab needs the URL until it has read the file
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    });
}
