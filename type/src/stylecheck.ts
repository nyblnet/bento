// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Style check — the painter, the tooltip and the settings. prose.ts finds;
// this shows.
//
// A VIEW, NEVER THE DOCUMENT. Whether style check is on, which checks run and
// which language the text is in are viewer preferences (localStorage, guarded
// — storage can throw). Findings are painted with the CSS Custom Highlight
// API, which draws over text WITHOUT a single DOM node in the editable host:
// editor.ts reconciles that DOM against the model, and a span inserted here
// would be read back as document text. So nothing reaches the model, the save,
// the preview or the print — the print frame is a fresh document with no
// highlight registry at all. Where the API is missing (older engines), style
// check says so and draws nothing rather than falling back to spans.
//
// FAST ON A LONG DOCUMENT. Findings are cached per BLOCK OBJECT in a WeakMap.
// The store replaces only the blocks an edit touched and keeps the rest as
// the same objects, so after a keystroke one paragraph is re-linted, not the
// hundred pages around it. Painting is debounced and runs after pagination.
//
// A FIX is one undo step through the store, through spliceText (so marks,
// footnote anchors, citations, fields and cross-references move with the
// text), and through trackEdit when the document is recording changes — a
// suggestion accepted in a tracked contract is a tracked change like any other
// edit, attributed to whoever accepted it.

import './stylecheck.css';
import { t } from './i18n.ts';
import { registerMenuItem, registerReady, registerPaginated, type FeatureContext } from './features.ts';
import { lintBlock, KINDS, LANGS, LONG_SENTENCE, langFor, type Finding, type FindingKind } from './prose.ts';
import { spliceText, type Block } from './model.ts';
import { tracking, trackEdit } from './track.ts';
import { knownAuthor } from './comments.ts';
import { pointAt } from './find.ts';

// ─────────────────────────────────────────────────────── preferences

const KEY_ON = 'bento-type-style';
const KEY_OFF_KINDS = 'bento-type-style-off';
const KEY_LANG = 'bento-type-style-lang';

const lsGet = (k: string): string | null => { try { return localStorage.getItem(k); } catch { return null; } };
const lsSet = (k: string, v: string | null): void => {
  try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { /* private mode */ }
};

let on = lsGet(KEY_ON) === 'on';
let lang = langFor(lsGet(KEY_LANG) ?? (typeof navigator !== 'undefined' ? navigator.language : 'en'));
const offKinds = new Set<FindingKind>(
  (lsGet(KEY_OFF_KINDS) ?? '').split(',').filter((k): k is FindingKind => (KINDS as readonly string[]).includes(k)));
const enabled = (): Set<FindingKind> => new Set(KINDS.filter(k => !offKinds.has(k)));

/** The highlight registry, when the browser has one. */
const registry = (): HighlightRegistry | null =>
  typeof CSS !== 'undefined' && 'highlights' in CSS ? CSS.highlights : null;
const HL = (k: FindingKind) => `t-style-${k}`;

// ─────────────────────────────────────────────────────────── words
//
// Resolved at call time, never at import: the locale is not known yet when
// this module is evaluated.

const kindName = (k: FindingKind): string => ({
  filler: t('Filler word'),
  weasel: t('Weasel word'),
  redundancy: t('Redundancy'),
  cliche: t('Cliché'),
  legalese: t('Legal drafting'),
  repeat: t('Repeated word'),
  passive: t('Passive voice'),
  long: t('Long sentence'),
}[k]);

function hintText(f: Finding): string {
  if (f.hint === 'legalese:and/or') return t('“and/or” is ambiguous. Say “A or B or both”, or choose one.');
  if (f.hint === 'legalese:best efforts') return t('“Best efforts” is read differently by different courts. Define the standard.');
  switch (f.kind) {
    case 'filler': return t('Often adds nothing. Try the sentence without it.');
    case 'weasel': return t('A vague hedge or attribution. Say who, or commit.');
    case 'redundancy': return t('Says the same thing twice.');
    case 'cliche': return t('A stock phrase. Say it plainly.');
    case 'legalese': return t('A legal doublet or archaism. One word usually does the job.');
    case 'repeat': return t('The same word twice in a row.');
    case 'passive': return t('Possibly passive voice (a heuristic). Who does it?');
    case 'long': return t('Over {n} words. Consider splitting it.', { n: LONG_SENTENCE });
  }
}

// ──────────────────────────────────────────────────────────── findings

interface Cached { key: string; list: Finding[] }
const cache = new WeakMap<Block, Cached>();

function findingsOf(b: Block): Finding[] {
  const key = `${lang}|${[...offKinds].sort().join(',')}`;
  const c = cache.get(b);
  if (c && c.key === key) return c.list;
  let list: Finding[];
  try { list = lintBlock(b, lang, enabled()); } catch { list = []; }
  cache.set(b, { key, list });
  return list;
}

/** What is painted now: block id → findings with their live ranges. */
let painted = new Map<string, Array<{ f: Finding; r: Range }>>();
let ctxRef: FeatureContext | null = null;
let timer: number | undefined;

function counts(ctx: FeatureContext): Map<FindingKind, number> {
  const m = new Map<FindingKind, number>();
  for (const b of ctx.store.doc.body) for (const f of findingsOf(b)) m.set(f.kind, (m.get(f.kind) ?? 0) + 1);
  return m;
}

function clear(): void {
  const reg = registry();
  if (reg) for (const k of KINDS) reg.delete(HL(k));
  painted = new Map();
  hideTip();
}

function paint(): void {
  const ctx = ctxRef;
  if (!ctx) return;
  const reg = registry();
  if (!on || !reg) { clear(); return; }
  const host = ctx.editor.host;
  const byKind = new Map<FindingKind, Range[]>();
  const next = new Map<string, Array<{ f: Finding; r: Range }>>();
  for (const b of ctx.store.doc.body) {
    const list = findingsOf(b);
    if (!list.length) continue;
    const el = host.querySelector<HTMLElement>(`[data-id="${CSS.escape(b.id)}"]`);
    if (!el) continue;
    const rows: Array<{ f: Finding; r: Range }> = [];
    for (const f of list) {
      const a = pointAt(el, f.from), z = pointAt(el, f.to);
      if (!a || !z) continue;
      const r = document.createRange();
      try { r.setStart(a.node, a.offset); r.setEnd(z.node, z.offset); } catch { continue; }
      rows.push({ f, r });
      const arr = byKind.get(f.kind) ?? [];
      arr.push(r);
      byKind.set(f.kind, arr);
    }
    if (rows.length) next.set(b.id, rows);
  }
  for (const k of KINDS) {
    const rs = byKind.get(k);
    if (rs?.length) reg.set(HL(k), new Highlight(...rs)); else reg.delete(HL(k));
  }
  painted = next;
  if (tipFor && !painted.get(tipFor.block)?.some(x => sameFinding(x.f, tipFor!.f))) hideTip();
}

const schedule = (delay = 250): void => {
  clearTimeout(timer);
  timer = setTimeout(paint, delay) as unknown as number;
};

const sameFinding = (a: Finding, b: Finding) => a.from === b.from && a.to === b.to && a.kind === b.kind;

// ─────────────────────────────────────────────────────────────── fixes

/** Apply a finding's fix to a block: ONE commit, tracked when the document is. */
export function applyFix(ctx: FeatureContext, blockId: string, f: Finding): boolean {
  if (!f.fix || ctx.store.locked) return false;
  const fix = f.fix;
  let done = false;
  ctx.store.breakRun();
  ctx.store.commit(d => {
    const i = d.body.findIndex(b => b.id === blockId);
    if (i < 0) return;
    const prev = d.body[i];
    if (fix.to > prev.text.length || fix.from < 0 || fix.from > fix.to) return;
    // The words under the offsets must still be the words that were linted.
    // If anything moved them since (a peer's edit inside the repaint debounce,
    // a scripted apply), do nothing: the repaint below shows fresh findings.
    if (fix.was === undefined || prev.text.slice(fix.from, fix.to) !== fix.was) return;
    const next = spliceText(prev, fix.from, fix.to - fix.from, fix.text);
    d.body[i] = tracking(d) ? trackEdit(prev, next, knownAuthor() || 'Anonymous', new Date().toISOString()) : next;
    done = true;
  }, { scope: { block: blockId } });
  ctx.store.breakRun();
  if (done) { ctx.editor.render(); ctx.refresh(); }
  else paint();
  return done;
}

// ───────────────────────────────────────────────────────────── tooltip

let tip: HTMLElement | null = null;
let tipFor: { block: string; f: Finding } | null = null;
let hideT: number | undefined;

function hideTip(): void {
  tip?.remove();
  tip = null;
  tipFor = null;
}

function showTip(block: string, f: Finding, r: Range): void {
  const ctx = ctxRef;
  if (!ctx) return;
  if (tipFor && tipFor.block === block && sameFinding(tipFor.f, f)) return;
  hideTip();
  const box = document.createElement('div');
  box.className = 't-style-tip';
  box.dataset.kind = f.kind;
  box.setAttribute('role', 'tooltip');
  box.setAttribute('data-bento-transient', '');
  const head = document.createElement('div');
  head.className = 't-style-tip-k';
  head.textContent = kindName(f.kind);
  const body = document.createElement('div');
  body.className = 't-style-tip-h';
  body.textContent = hintText(f);
  box.append(head, body);
  const row = document.createElement('div');
  row.className = 't-style-tip-row';
  if (f.fix && !ctx.store.locked) {
    const apply = document.createElement('button');
    apply.type = 'button';
    apply.className = 't-btn t-primary';
    apply.textContent = f.fix.text ? t('Change to “{text}”', { text: f.fix.text }) : t('Delete it');
    // mousedown, not click: a click would first move the caret out of the
    // paragraph, and the tooltip would be gone before the click arrived
    apply.addEventListener('mousedown', e => {
      e.preventDefault();
      const fb = block, ff = f;
      hideTip();
      applyFix(ctx, fb, ff);
    });
    row.append(apply);
  }
  const mute = document.createElement('button');
  mute.type = 'button';
  mute.className = 't-btn';
  mute.textContent = t('Hide these');
  mute.title = t('Stop checking for this — change it back in Style check settings');
  mute.addEventListener('mousedown', e => {
    e.preventDefault();
    offKinds.add(f.kind);
    saveKinds();
    hideTip();
    paint();
  });
  row.append(mute);
  box.append(row);
  box.addEventListener('mouseenter', () => clearTimeout(hideT));
  box.addEventListener('mouseleave', () => { hideT = setTimeout(hideTip, 250) as unknown as number; });
  document.body.append(box);
  const rect = r.getBoundingClientRect();
  const bw = box.offsetWidth, bh = box.offsetHeight;
  let x = Math.min(Math.max(8, rect.left), window.innerWidth - bw - 8);
  let y = rect.bottom + 6;
  if (y + bh > window.innerHeight - 8) y = Math.max(8, rect.top - bh - 6);
  box.style.left = `${x}px`;
  box.style.top = `${y}px`;
  tip = box;
  tipFor = { block, f };
}

/** The painted finding at a DOM point, if any. */
function findingAt(node: Node, offset: number): { block: string; f: Finding; r: Range } | null {
  const el = (node.nodeType === 1 ? node as Element : node.parentElement)?.closest<HTMLElement>('[data-id]');
  const id = el?.dataset.id;
  if (!id) return null;
  const rows = painted.get(id);
  if (!rows) return null;
  // the narrowest finding wins where two overlap (a filler inside a long sentence)
  let best: { block: string; f: Finding; r: Range } | null = null;
  for (const x of rows) {
    let hit = false;
    try { hit = x.r.isPointInRange(node, offset) && !(x.r.endContainer === node && x.r.endOffset === offset); } catch { hit = false; }
    if (hit && (!best || x.f.to - x.f.from < best.f.to - best.f.from)) best = { block: id, f: x.f, r: x.r };
  }
  return best;
}

function pointFrom(x: number, y: number): { node: Node; offset: number } | null {
  const d = document as Document & {
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
    caretRangeFromPoint?: (x: number, y: number) => Range | null;
  };
  if (d.caretPositionFromPoint) {
    const p = d.caretPositionFromPoint(x, y);
    return p ? { node: p.offsetNode, offset: p.offset } : null;
  }
  const r = d.caretRangeFromPoint?.(x, y);
  return r ? { node: r.startContainer, offset: r.startOffset } : null;
}

// ──────────────────────────────────────────────────────────── settings

function saveKinds(): void {
  lsSet(KEY_OFF_KINDS, offKinds.size ? [...offKinds].join(',') : null);
}

function setOn(ctx: FeatureContext, next: boolean): void {
  on = next;
  lsSet(KEY_ON, on ? 'on' : null);
  document.documentElement.classList.toggle('t-style-on', on);
  if (!on) { clear(); ctx.toast(t('Style check off')); return; }
  if (!registry()) { ctx.toast(t('Style check needs a newer browser to show its suggestions.')); return; }
  paint();
  let n = 0;
  for (const v of counts(ctx).values()) n += v;
  ctx.toast(n === 1 ? t('Style check on — 1 suggestion') : t('Style check on — {n} suggestions', { n }));
}

const AUTONYM: Record<string, string> = { en: 'English', de: 'Deutsch', fr: 'Français', es: 'Español' };

function openSettings(ctx: FeatureContext): void {
  hideTip();
  const back = document.createElement('div');
  back.className = 't-overlay';
  back.setAttribute('data-bento-transient', '');
  const card = document.createElement('div');
  card.className = 't-dlg t-style-dlg';
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-modal', 'true');
  card.setAttribute('aria-label', t('Style check'));
  const prevFocus = document.activeElement as HTMLElement | null;
  const close = () => { back.remove(); document.removeEventListener('keydown', onKey, true); prevFocus?.focus?.(); };

  const h = (s: string) => { const n = document.createElement('h2'); n.className = 't-dlg-h'; n.textContent = s; return n; };
  const master = document.createElement('label');
  master.className = 't-style-row t-style-master';
  const mBox = document.createElement('input');
  mBox.type = 'checkbox';
  mBox.checked = on;
  const mText = document.createElement('span');
  mText.textContent = t('Show style suggestions');
  master.append(mBox, mText);

  const note = document.createElement('p');
  note.className = 't-note';
  note.textContent = t('Checked here, on this device. Nothing is sent anywhere, and nothing is saved into the document.');

  const list = document.createElement('div');
  list.className = 't-style-kinds';
  const c = counts(ctx);
  const rows: HTMLInputElement[] = [];
  for (const k of KINDS) {
    const row = document.createElement('label');
    row.className = 't-style-row';
    row.dataset.kind = k;
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = !offKinds.has(k);
    box.addEventListener('change', () => {
      if (box.checked) offKinds.delete(k); else offKinds.add(k);
      saveKinds();
      paint();
    });
    rows.push(box);
    const sw = document.createElement('span');
    sw.className = 't-style-swatch';
    sw.setAttribute('aria-hidden', 'true');
    const name = document.createElement('span');
    name.className = 't-style-name';
    name.textContent = kindName(k);
    const n = document.createElement('span');
    n.className = 't-style-count';
    n.textContent = offKinds.has(k) ? '' : String(c.get(k) ?? 0);
    row.append(box, sw, name, n);
    list.append(row);
  }
  const sync = () => { for (const r of rows) r.disabled = !mBox.checked; list.classList.toggle('off', !mBox.checked); };
  mBox.addEventListener('change', () => { setOn(ctx, mBox.checked); sync(); });
  sync();

  const langRow = document.createElement('div');
  langRow.className = 't-row';
  const ll = document.createElement('span');
  ll.textContent = t('Language of the text');
  const sel = document.createElement('select');
  sel.className = 't-select';
  for (const code of LANGS) {
    const o = document.createElement('option');
    o.value = code;
    o.textContent = AUTONYM[code] ?? code;
    sel.append(o);
  }
  sel.value = lang;
  sel.addEventListener('change', () => { lang = langFor(sel.value); lsSet(KEY_LANG, lang); paint(); });
  langRow.append(ll, sel);
  const langNote = document.createElement('p');
  langNote.className = 't-note';
  langNote.textContent = t('Every check runs on English. Other languages check filler words only, for now.');

  const foot = document.createElement('div');
  foot.className = 't-dlg-foot';
  const done = document.createElement('button');
  done.type = 'button';
  done.className = 't-btn t-primary';
  done.textContent = t('Done');
  done.addEventListener('click', close);
  foot.append(done);

  card.append(h(t('Style check')), master, note, h(t('Checks')), list, langRow, langNote, foot);
  back.append(card);
  back.addEventListener('mousedown', e => { if (e.target === back) close(); });
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; }
    if (e.key === 'Tab') {
      const f = [...card.querySelectorAll<HTMLElement>('input,select,button')].filter(x => !(x as HTMLInputElement).disabled);
      if (!f.length) return;
      const i = f.indexOf(document.activeElement as HTMLElement);
      if (e.shiftKey && i <= 0) { e.preventDefault(); f[f.length - 1].focus(); }
      else if (!e.shiftKey && i === f.length - 1) { e.preventDefault(); f[0].focus(); }
    }
  };
  document.addEventListener('keydown', onKey, true);
  document.body.append(back);
  mBox.focus();
}

// ────────────────────────────────────────────────────────────── wiring

registerMenuItem({
  id: 'style-check',
  get label() { return on ? t('Turn off style check') : t('Turn on style check'); },
  order: 40,
  run(ctx) { setOn(ctx, !on); },
});

registerMenuItem({
  id: 'style-check-settings',
  get label() { return t('Style check settings…'); },
  order: 41,
  run(ctx) { openSettings(ctx); },
});

registerReady(ctx => {
  ctxRef = ctx;
  document.documentElement.classList.toggle('t-style-on', on);
  ctx.store.on(() => { if (on) schedule(); });
  const host = ctx.editor.host;
  let raf = 0;
  host.addEventListener('mousemove', e => {
    if (!on || !painted.size) return;
    if (raf) return;
    const x = e.clientX, y = e.clientY;
    raf = requestAnimationFrame(() => {
      raf = 0;
      const p = pointFrom(x, y);
      const hit = p ? findingAt(p.node, p.offset) : null;
      if (hit) {
        // a point inside a word can resolve to the word's far side; check the
        // pointer is really over the painted text before showing anything
        const rects = [...hit.r.getClientRects()];
        if (rects.some(rc => x >= rc.left - 1 && x <= rc.right + 1 && y >= rc.top - 2 && y <= rc.bottom + 2)) {
          clearTimeout(hideT);
          showTip(hit.block, hit.f, hit.r);
          return;
        }
      }
      if (tip) { clearTimeout(hideT); hideT = setTimeout(hideTip, 300) as unknown as number; }
    });
  });
  // Leaving the text hides the tooltip — unless the pointer went onto it.
  host.addEventListener('mouseleave', () => {
    if (!tip) return;
    clearTimeout(hideT);
    hideT = setTimeout(() => { if (!tip?.matches(':hover')) hideTip(); }, 300) as unknown as number;
  });
  // The caret is the keyboard's pointer: resting it on a finding shows the
  // same tooltip, so a fix is reachable without a mouse.
  document.addEventListener('selectionchange', () => {
    if (!on || !painted.size) return;
    const s = getSelection();
    if (!s || !s.rangeCount || !s.isCollapsed || !host.contains(s.anchorNode)) return;
    const hit = findingAt(s.anchorNode!, s.anchorOffset);
    if (hit) showTip(hit.block, hit.f, hit.r);
    else if (tip && !tip.matches(':hover')) hideTip();
  });
  addEventListener('scroll', () => hideTip(), true);
  if (on) schedule(0);
});

// After every pagination the block elements may be new — repaint on them.
registerPaginated(() => { if (on) schedule(0); });

/** For rigs and scripting: what style check sees right now. */
export const _styleCheck = {
  isOn: () => on,
  setOn: (v: boolean) => { if (ctxRef) setOn(ctxRef, v); },
  findings: () => [...painted.entries()].map(([block, rows]) => rows.map(x => ({ block, ...x.f }))).flat(),
  apply: (block: string, i: number) => {
    const rows = painted.get(block);
    return !!(ctxRef && rows?.[i] && applyFix(ctxRef, block, rows[i].f));
  },
  paintNow: () => paint(),
};
(globalThis as unknown as { __bentoStyleCheck?: unknown }).__bentoStyleCheck = _styleCheck;
