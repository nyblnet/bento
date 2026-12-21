// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Snippets and signatures, the screen part:
//
//   - in the composer, `;` at the start of a word opens a search of the
//     file's snippets under the caret. Typing filters, the arrows choose,
//     Enter or Tab inserts (variables filled in, the caret at {cursor}), Esc
//     closes it and keeps what was typed;
//   - the composer puts the signature for its From address below what is
//     written (above the quoted text of a reply or forward), and a small menu
//     swaps it for another or none without leaving two;
//   - the "Snippets and signatures" sheet lists, adds, edits and deletes
//     them. Every change is one named, undoable store commit.
//
// The pure rules (search, variables, where a signature goes) are snippets.ts.
// Everything is built with textContent: a snippet can come from a file
// someone else wrote, so its text is never markup.

import './snippets.css';
import { el } from './chrome.ts';
import { t, locale } from './i18n.ts';
import type { AppContext } from './ctx.ts';
import type { MailDoc, Template, Signature } from './model.ts';
import { uid } from './model.ts';
import { parseAddressList, type Address } from './mime.ts';
import { openDialog, openMenu, textButton, icon, type MenuItem } from './mail-ui.ts';
import {
  matchSnippets, snippetVars, expandSnippet, snippetQueryAt, normShortcut,
  pickSignature, signatureBlock, swapSignature, findSignature, VARIABLES, type SignatureAt,
} from './snippets.ts';

/** The composer that is open, for the `;` command. */
let active: { pick(): void } | null = null;

// ──────────────────────────────────────────────────────── caret position

/** Where the caret at `pos` is drawn, in the viewport: a mirror of the
 *  textarea with the same metrics, measured at a marker. */
function caretRect(area: HTMLTextAreaElement, pos: number): { left: number; top: number; bottom: number } {
  const cs = getComputedStyle(area);
  const m = el('div');
  for (const p of ['boxSizing', 'width', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'borderTopWidth',
    'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth', 'fontFamily', 'fontSize', 'fontWeight', 'fontStyle',
    'lineHeight', 'letterSpacing', 'wordSpacing', 'tabSize', 'textIndent', 'textTransform'] as const) {
    (m.style as unknown as Record<string, string>)[p] = cs[p] as string;
  }
  m.style.position = 'fixed';
  m.style.visibility = 'hidden';
  m.style.whiteSpace = 'pre-wrap';
  m.style.overflowWrap = 'break-word';
  m.style.top = '0';
  m.style.left = '-9999px';
  m.textContent = area.value.slice(0, pos);
  const mark = el('span', '', '\u200b');
  m.append(mark);
  document.body.append(m);
  const r = area.getBoundingClientRect();
  const top = r.top + mark.offsetTop - area.scrollTop;
  const left = r.left + mark.offsetLeft - area.scrollLeft;
  const h = mark.offsetHeight || parseFloat(cs.lineHeight) || 18;
  m.remove();
  return { left, top, bottom: top + h };
}

// ──────────────────────────────────────────────────── editing the text

/**
 * Replace `start..end` of the textarea with `str` the way typing would, so
 * the browser's own ⌘Z takes a snippet or a signature swap back out (setting
 * `value` or setRangeText empties that history). Only while the textarea has
 * the focus; otherwise, or where execCommand is gone, setRangeText.
 */
function replaceText(area: HTMLTextAreaElement, start: number, end: number, str: string): void {
  const want = area.value.slice(0, start) + str + area.value.slice(end);
  if (document.activeElement === area && (start !== end || str)) {
    try {
      area.setSelectionRange(start, end);
      const done = str ? document.execCommand('insertText', false, str) : document.execCommand('delete', false);
      if (done && area.value === want) return;
    } catch { /* fall through */ }
    if (area.value === want) return;
  }
  area.setRangeText(str, start, end, 'end');
}

/** The one changed stretch between two texts: [start, end in `a`, end in `b`]. */
function changed(a: string, b: string): [number, number, number] {
  let s = 0;
  while (s < a.length && s < b.length && a[s] === b[s]) s++;
  let ea = a.length, eb = b.length;
  while (ea > s && eb > s && a[ea - 1] === b[eb - 1]) { ea--; eb--; }
  return [s, ea, eb];
}

// ──────────────────────────────────────────────────────── in the composer

export interface ComposerParts {
  text: HTMLTextAreaElement;
  to: HTMLInputElement;
  cc: HTMLInputElement;
  subject: HTMLInputElement;
  /** who the message is from now */
  from: () => Address;
  /** what is being written: a reply or forward has quoted text under it;
   *  an edited draft already has whatever signature it had */
  kind: 'new' | 'reply' | 'forward' | 'edit';
}

export interface ComposerSnippets {
  /** the signature control, for the From row */
  sigButton: HTMLButtonElement;
  /** the From address changed: its signature replaces the one put in, unless one was chosen by hand */
  fromChanged(): void;
  /** the composer closed */
  detach(): void;
}

/**
 * Wire snippets and the signature into a composer. Call before the composer
 * notes its initial text, so a signature alone does not count as an edit.
 */
export function attachSnippets(ctx: AppContext, parts: ComposerParts): ComposerSnippets {
  const { text, to, cc, subject } = parts;
  const doc = (): MailDoc => ctx.store.doc;

  // ── the signature
  let at: SignatureAt = parts.kind === 'reply' || parts.kind === 'forward' ? 'above-quote' : 'end';
  let sig: Signature | null = null;
  let block = '';
  /** our own edits fire `input` too: not a `;` typed */
  let busy = false;
  let chosen = false;
  const sigButton = textButton('', () => sigMenu(), 'mv-linkbtn m-snip-sigbtn');
  sigButton.setAttribute('aria-haspopup', 'menu');
  const paintSig = () => {
    sigButton.textContent = sig ? t('Signature: {name}', { name: sig.name || t('Untitled') }) : t('No signature');
    sigButton.title = t('Choose the signature for this message');
  };
  const useSig = (next: Signature | null) => {
    const nextBlock = signatureBlock(next);
    const caret = text.selectionStart;
    const before = text.value;
    const after = swapSignature(before, block, nextBlock, at);
    const [s, ea, eb] = changed(before, after);
    if (text.isConnected) text.focus();
    busy = true;
    try { replaceText(text, s, ea, after.slice(s, eb)); } finally { busy = false; }
    // keep the caret where it was in what is written: shifted only when it was past the change
    const moved = caret <= s ? caret : caret >= ea ? caret + eb - ea : s;
    try { text.setSelectionRange(moved, moved); } catch { /* detached */ }
    sig = next; block = nextBlock;
    paintSig();
  };
  const sigMenu = () => {
    const items: MenuItem[] = doc().signatures.map((s) => ({
      label: s.from ? `${s.name || t('Untitled')} · ${s.from}` : (s.name || t('Untitled')),
      checked: sig?.id === s.id,
      run: () => { chosen = true; useSig(s); text.focus(); },
    }));
    items.push({ label: t('No signature'), checked: !sig, run: () => { chosen = true; useSig(null); text.focus(); } });
    items.push({ label: t('Snippets and signatures…'), icon: 'edit', run: () => openSnippetsSheet(ctx) });
    openMenu(sigButton, items, t('Signature'));
  };
  if (parts.kind !== 'edit') useSig(pickSignature(doc().signatures, parts.from().addr));
  else {
    // an edited draft: the signature it already carries, if it is one of the
    // file's and still whole, is the one a switch replaces (never a second)
    const here = parts.from().addr;
    const mine = [...doc().signatures].sort((a, b) => Number(!!b.from && b.from.toLowerCase() === here.toLowerCase()) - Number(!!a.from && a.from.toLowerCase() === here.toLowerCase()));
    for (const s of mine) {
      const b = signatureBlock(s);
      if (!b) continue;
      const where = findSignature(text.value, b, 'end') >= 0 ? 'end' : findSignature(text.value, b, 'above-quote') >= 0 ? 'above-quote' : null;
      if (where) { sig = s; block = b; at = where; chosen = true; break; }
    }
    paintSig();
  }

  // ── the snippet search
  const pop = el('div', 'm-snip-pop');
  pop.id = uid('snip');
  pop.setAttribute('role', 'listbox');
  pop.setAttribute('aria-label', t('Snippets'));
  text.setAttribute('aria-autocomplete', 'list');
  let open = false;
  let start = -1;
  let found: Template[] = [];
  let cur = 0;
  /** where a search was dismissed with Esc: it stays closed for that `;` */
  let dismissedAt = -1;

  const close = () => {
    if (!open) return;
    open = false;
    pop.remove();
    text.removeAttribute('aria-expanded');
    text.removeAttribute('aria-controls');
    text.removeAttribute('aria-activedescendant');
  };
  const paint = (query: string) => {
    found = matchSnippets(doc().templates, query);
    cur = Math.min(cur, Math.max(0, found.length - 1));
    pop.replaceChildren();
    if (!found.length) {
      pop.append(el('div', 'm-snip-none', doc().templates.length
        ? t('No snippet matches “{query}”', { query })
        : t('No snippets yet. Add them in Snippets and signatures, in the File menu.')));
      text.removeAttribute('aria-activedescendant');
    }
    found.slice(0, 8).forEach((s, i) => {
      const o = el('div', 'm-snip-opt');
      o.id = `${pop.id}-${i}`;
      o.setAttribute('role', 'option');
      o.setAttribute('aria-selected', String(i === cur));
      const head = el('div', 'm-snip-opt-head');
      head.append(el('span', 'm-snip-opt-name', s.name || t('Untitled')));
      const sc = normShortcut(s.shortcut);
      if (sc) head.append(el('kbd', 'm-kbd m-snip-opt-sc', `;${sc}`));
      o.append(head, el('div', 'm-snip-opt-body', s.body.replace(/\s+/g, ' ').slice(0, 90)));
      o.addEventListener('mousedown', (e) => e.preventDefault());   // keep the caret in the text
      o.addEventListener('click', () => { cur = i; insert(); });
      pop.append(o);
      if (i === cur) text.setAttribute('aria-activedescendant', o.id);
    });
    found = found.slice(0, 8);
  };
  const place = () => {
    const r = caretRect(text, start);
    const w = Math.min(360, innerWidth - 16);
    pop.style.width = `${w}px`;
    pop.style.left = `${Math.max(8, Math.min(r.left, innerWidth - w - 8))}px`;
    const h = pop.offsetHeight;
    pop.style.top = `${r.bottom + 4 + h > innerHeight - 8 ? Math.max(8, r.top - h - 4) : r.bottom + 4}px`;
  };
  const update = (typedSemicolon: boolean) => {
    const q = snippetQueryAt(text.value, text.selectionStart);
    if (!q || text.selectionStart !== text.selectionEnd || q.start === dismissedAt) { close(); return; }
    if (!open && !typedSemicolon) return;
    if (!open || q.start !== start) cur = 0;
    start = q.start;
    if (!open) {
      open = true;
      document.body.append(pop);
      text.setAttribute('aria-expanded', 'true');
      text.setAttribute('aria-controls', pop.id);
    }
    paint(q.query);
    place();
  };
  const insert = () => {
    const tpl = found[cur];
    const end = text.selectionStart;
    close();
    if (!tpl) return;
    // fields first, so a To the snippet fills is the one its variables read
    if (tpl.to && !to.value.trim()) to.value = tpl.to;
    if (tpl.cc && !cc.value.trim()) cc.value = tpl.cc;
    const vars = snippetVars({
      to: parseAddressList(to.value)[0] ?? null, me: parts.from(),
      now: Date.now(), tz: ctx.viewerTz(), locale: locale(),
    });
    if (tpl.subject && !subject.value.trim()) subject.value = expandSnippet(tpl.subject, vars).text;
    const out = expandSnippet(tpl.body, vars);
    text.focus();
    busy = true;
    try { replaceText(text, start, end, out.text); } finally { busy = false; }
    const caret = start + out.cursor;
    text.setSelectionRange(caret, caret);
    text.focus();
  };

  const onInput = (e: Event) => {
    if (busy) return;
    const ie = e as InputEvent;
    update(ie.inputType === 'insertText' && (ie.data ?? '').endsWith(';'));
  };
  const onKey = (e: KeyboardEvent) => {
    if (!open || e.isComposing) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!found.length) return;
      e.preventDefault();
      cur = (cur + (e.key === 'ArrowDown' ? 1 : found.length - 1)) % found.length;
      paint(snippetQueryAt(text.value, text.selectionStart)?.query ?? '');
    } else if ((e.key === 'Enter' || e.key === 'Tab') && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey) {
      if (!found.length) { close(); return; }
      e.preventDefault(); e.stopPropagation();
      insert();
    } else if (e.key === 'Escape') {
      // the composer stays open, and the ';' and what follows it stay as typed
      e.preventDefault(); e.stopPropagation();
      dismissedAt = start;
      close();
    }
  };
  const recheck = () => { if (open) update(false); };
  text.addEventListener('input', onInput);
  text.addEventListener('keydown', onKey);
  text.addEventListener('click', recheck);
  text.addEventListener('keyup', (e) => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'Home' || e.key === 'End') recheck(); });
  text.addEventListener('blur', close);
  text.addEventListener('scroll', () => { if (open) place(); });

  const me = {
    pick() {
      // the `;` command: as if `;` had been typed at the caret
      text.focus();
      const pos = text.selectionStart;
      const pre = text.value.slice(0, pos);
      const lead = pre && !/\s$/.test(pre) ? ' ;' : ';';
      busy = true;
      try { replaceText(text, pos, text.selectionEnd, lead); } finally { busy = false; }
      dismissedAt = -1;
      update(true);
    },
  };
  active = me;
  return {
    sigButton,
    fromChanged() { if (!chosen && parts.kind !== 'edit') useSig(pickSignature(doc().signatures, parts.from().addr)); },
    detach() { close(); if (active === me) active = null; },
  };
}

// ───────────────────────────────────────────────────── the management sheet

const shortLine = (s: string): string => s.replace(/\s+/g, ' ').trim().slice(0, 110);

function inputRow(label: string, value: string, placeholder = ''): { row: HTMLElement; input: HTMLInputElement } {
  const row = el('label', 'm-snip-field');
  const input = el('input', 'mv-input');
  input.type = 'text'; input.value = value; input.placeholder = placeholder;
  input.autocomplete = 'off'; input.spellcheck = false;
  row.append(el('span', 'm-snip-field-k', label), input);
  return { row, input };
}

function bodyRow(label: string, value: string): { row: HTMLElement; area: HTMLTextAreaElement } {
  const row = el('label', 'm-snip-field');
  const area = el('textarea', 'mv-input m-snip-body');
  area.value = value;
  row.append(el('span', 'm-snip-field-k', label), area);
  return { row, area };
}

/** Add or edit one snippet. `id` absent: a new one. */
function editSnippet(ctx: AppContext, id?: string): void {
  const old = id ? ctx.store.doc.templates.find((s) => s.id === id) : undefined;
  const name = inputRow(t('Name'), old?.name ?? '', t('Thanks'));
  name.input.dataset.autofocus = '';
  const sc = inputRow(t('Shortcut'), normShortcut(old?.shortcut), t('thx'));
  sc.input.title = t('Type ; and this in a message to find the snippet');
  const subject = inputRow(t('Subject'), old?.subject ?? '', t('Optional: used when the subject is empty'));
  const to = inputRow(t('To'), old?.to ?? '', t('Optional: used when To is empty'));
  const cc = inputRow(t('Cc'), old?.cc ?? '', t('Optional: used when Cc is empty'));
  const body = bodyRow(t('Text'), old?.body ?? '');
  const vars = el('p', 'm-snip-hint', t('You can use {vars}. Anything else in braces stays as typed.', {
    vars: VARIABLES.map((v) => `{${v}}`).join(' '),
  }));
  const err = el('div', 'mv-field-err');
  const save = (): void | false => {
    const n = name.input.value.trim(), s = normShortcut(sc.input.value);
    if (!n && !s) { err.textContent = t('Give the snippet a name or a shortcut.'); name.input.focus(); return false; }
    if (!body.area.value.trim()) { err.textContent = t('Write the text the snippet inserts.'); body.area.focus(); return false; }
    if (/\s/.test(s)) { err.textContent = t('A shortcut is one word, with no spaces.'); sc.input.focus(); return false; }
    if (s && ctx.store.doc.templates.some((x) => x.id !== id && normShortcut(x.shortcut) === s)) {
      err.textContent = t('Another snippet has this shortcut.'); sc.input.focus(); return false;
    }
    const fields = { name: n || s, shortcut: s, subject: subject.input.value.trim(), to: to.input.value.trim(), cc: cc.input.value.trim() };
    const text = body.area.value.replace(/\r\n?/g, '\n');
    ctx.store.commit((doc) => {
      let item = id ? doc.templates.find((x) => x.id === id) : undefined;
      if (!item) {
        const taken = new Set(doc.templates.map((x) => x.id));
        let nid = uid('t');
        while (taken.has(nid)) nid = uid('t');
        item = { id: nid, name: '', body: '' };
        doc.templates.push(item);
      }
      // edited in place: fields a newer version wrote ride along
      item.name = fields.name;
      item.body = text;
      for (const k of ['shortcut', 'subject', 'to', 'cc'] as const) {
        if (fields[k]) item[k] = fields[k]; else delete item[k];
      }
    }, old ? t('Edit snippet') : t('Add snippet'));
  };
  const submit = (e: KeyboardEvent) => {
    if (e.key === 'Enter' && (e.target instanceof HTMLInputElement || e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      if (save() !== false) dlg.close();
    }
  };
  const dlg = openDialog({
    title: old ? t('Edit snippet') : t('New snippet'), cls: 'm-snip-edit',
    body: [name.row, sc.row, body.row, vars, subject.row, to.row, cc.row, err],
    actions: [{ label: t('Save'), kind: 'primary', run: save }],
  });
  dlg.box.addEventListener('keydown', submit);
}

/** Add or edit one signature. */
function editSignature(ctx: AppContext, id?: string): void {
  const old = id ? ctx.store.doc.signatures.find((s) => s.id === id) : undefined;
  const name = inputRow(t('Name'), old?.name ?? '', t('Work'));
  name.input.dataset.autofocus = '';
  const from = inputRow(t('For'), old?.from ?? '', t('Any address'));
  from.input.title = t('The From address this signature is for. Empty: any address.');
  const def = el('label', 'm-snip-check');
  const box = el('input');
  box.type = 'checkbox';
  box.checked = old?.default === true;
  def.append(box, el('span', '', t('Use it by default for this address')));
  const body = bodyRow(t('Text'), old?.body ?? '');
  const err = el('div', 'mv-field-err');
  const save = (): void | false => {
    if (!body.area.value.trim()) { err.textContent = t('Write the signature.'); body.area.focus(); return false; }
    let addr = from.input.value.trim();
    if (addr) {
      const parsed = parseAddressList(addr);
      if (parsed.length !== 1 || !/^[^@\s]+@[^@\s]+$/.test(parsed[0].addr)) { err.textContent = t('Enter one mail address, or leave it empty.'); from.input.focus(); return false; }
      addr = parsed[0].addr;
    }
    const n = name.input.value.trim() || addr || t('Signature');
    const text = body.area.value.replace(/\r\n?/g, '\n');
    ctx.store.commit((doc) => {
      let item = id ? doc.signatures.find((x) => x.id === id) : undefined;
      if (!item) {
        const taken = new Set(doc.signatures.map((x) => x.id));
        let nid = uid('s');
        while (taken.has(nid)) nid = uid('s');
        item = { id: nid, name: '', body: '' };
        doc.signatures.push(item);
      }
      item.name = n;
      item.body = text;
      if (addr) item.from = addr; else delete item.from;
      if (box.checked) {
        // one default per address
        for (const s of doc.signatures) if (s !== item && (s.from ?? '').toLowerCase() === addr.toLowerCase()) delete s.default;
        item.default = true;
      } else delete item.default;
    }, old ? t('Edit signature') : t('Add signature'));
  };
  const dlg = openDialog({
    title: old ? t('Edit signature') : t('New signature'), cls: 'm-snip-edit',
    body: [name.row, from.row, def, body.row, err],
    actions: [{ label: t('Save'), kind: 'primary', run: save }],
  });
  dlg.box.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.target instanceof HTMLInputElement && e.target.type === 'text' || e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      if (save() !== false) dlg.close();
    }
  });
}

/** The sheet: every snippet and signature in the file, to add, edit and delete. */
export function openSnippetsSheet(ctx: AppContext): void {
  const snipList = el('div', 'm-snip-list');
  const sigList = el('div', 'm-snip-list');
  const row = (key: string, title: string, meta: string, preview: string, edit: () => void, del: () => void, what: string): HTMLElement => {
    const r = el('div', 'm-snip-row');
    const txt = el('div', 'm-snip-row-text');
    const head = el('div', 'm-snip-row-head');
    head.append(el('span', 'm-snip-row-name', title));
    if (meta) head.append(el('span', 'm-snip-row-meta', meta));
    txt.append(head, el('div', 'm-snip-row-body', preview));
    const eb = textButton(t('Edit'), edit, 'm-snip-row-btn');
    eb.setAttribute('aria-label', t('Edit {what}', { what }));
    const db = textButton('', del, 'mv-iconbtn m-snip-row-btn');
    db.append(icon('trash', 15));
    db.title = t('Delete {what}', { what });
    db.setAttribute('aria-label', db.title);
    eb.dataset.key = `${key}:e`;
    db.dataset.key = `${key}:d`;
    r.append(txt, eb, db);
    return r;
  };
  const paint = () => {
    const d = ctx.store.doc;
    snipList.replaceChildren();
    if (!d.templates.length) snipList.append(el('p', 'm-snip-empty', t('No snippets yet. A snippet is text you insert by typing ; and its shortcut in a message.')));
    for (const s of d.templates) {
      const sc = normShortcut(s.shortcut);
      const name = s.name || t('Untitled');
      snipList.append(row(`t:${s.id}`, name, sc ? `;${sc}` : '', shortLine(s.body), () => editSnippet(ctx, s.id), () => {
        ctx.store.commit((doc) => { doc.templates = doc.templates.filter((x) => x.id !== s.id); }, t('Delete snippet'));
        ctx.toast(t('Snippet deleted'));
      }, name));
    }
    sigList.replaceChildren();
    if (!d.signatures.length) sigList.append(el('p', 'm-snip-empty', t('No signatures yet. A signature is put below what you write, chosen by the address you write from.')));
    for (const s of d.signatures) {
      const name = s.name || t('Untitled');
      const meta = `${s.from || t('Any address')}${s.default ? ` · ${t('Default')}` : ''}`;
      sigList.append(row(`s:${s.id}`, name, meta, shortLine(s.body), () => editSignature(ctx, s.id), () => {
        ctx.store.commit((doc) => { doc.signatures = doc.signatures.filter((x) => x.id !== s.id); }, t('Delete signature'));
        ctx.toast(t('Signature deleted'));
      }, name));
    }
  };
  const section = (title: string, list: HTMLElement, add: HTMLButtonElement): HTMLElement => {
    const sec = el('section', 'm-snip-sec');
    const head = el('div', 'm-snip-sec-head');
    head.append(el('h3', 'm-sheet-head', title), add);
    sec.append(head, list);
    return sec;
  };
  const addSnip = textButton(t('New snippet'), () => editSnippet(ctx), 'mv-linkbtn m-snip-add');
  const addSig = textButton(t('New signature'), () => editSignature(ctx), 'mv-linkbtn m-snip-add');
  const note = el('p', 'm-snip-hint', t('Kept in this file, so they travel with the mailbox.'));
  // A repaint replaces the row buttons, so a delete (or an edit dialog that
  // closes back onto its old Edit button) would drop the focus on the page
  // behind the sheet. Put it back: on the same button if the row is still
  // there, else on the row that took its place, else on New snippet/signature.
  let lastKey = '';
  let lastAt = -1;
  const refocus = () => setTimeout(() => {
    const a = document.activeElement as HTMLElement | null;
    if (!box.isConnected || (a && a !== document.body && a.isConnected)) return;
    const list = lastKey.startsWith('s:') ? sigList : snipList;
    const same = box.querySelector<HTMLElement>(`[data-key="${CSS.escape(lastKey)}"]`);
    const rows = Array.from(list.querySelectorAll<HTMLElement>('.m-snip-row'));
    const near = rows[Math.min(Math.max(lastAt, 0), rows.length - 1)]?.querySelector<HTMLElement>(lastKey.endsWith(':d') ? '[data-key$=":d"]' : '[data-key$=":e"]');
    (same ?? near ?? (list === sigList ? addSig : addSnip)).focus();
  }, 0);
  paint();
  const off = ctx.store.on(() => { paint(); refocus(); });
  const { box } = openDialog({
    title: t('Snippets and signatures'), cls: 'm-snip-dialog',
    body: [section(t('Snippets'), snipList, addSnip), section(t('Signatures'), sigList, addSig), note],
    actions: [], cancel: t('Done'), onClose: off,
  });
  box.addEventListener('focusin', (e) => {
    const k = (e.target as HTMLElement).dataset?.key;
    if (!k) return;
    lastKey = k;
    const r = (e.target as HTMLElement).closest('.m-snip-row');
    lastAt = r?.parentElement ? Array.from(r.parentElement.children).indexOf(r) : -1;
  });
  addSnip.focus();
}

// ─────────────────────────────────────────────────────────────── commands

export function installSnippetCommands(ctx: AppContext): void {
  ctx.commands.add(
    { id: 'mail.snippets', group: 'write', label: () => t('Snippets and signatures'), run: () => openSnippetsSheet(ctx) },
    {
      id: 'compose.snippet', group: 'write', label: () => t('Insert a snippet (in a message)'), shown: ';',
      enabled: () => !!active, run: () => active?.pick(),
    },
  );
}
