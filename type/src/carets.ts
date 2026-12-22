// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Remote carets and selections — where each collaborator is typing, drawn on
// the page in their colour, as a shared document should show it.
//
// WHERE IT IS DRAWN. In a layer of its own beside the paper (`.t-carets`, a
// sibling of #deco inside .t-wrap), never inside the contentEditable host:
// editor.ts reconciles that DOM, and anything we put there would be read back
// as text by readBlock or wiped by the next render. Not in #deco either —
// drawPages() empties #deco on every pagination. The layer scrolls with the
// page, so a scroll needs no redraw; a re-render, a re-pagination, a resize or
// a peer moving does.
//
// HOW A MODEL OFFSET BECOMES A POINT. The same walk editor.ts #pointAt does —
// text nodes counted, note/xref/cite/field atoms skipped — re-stated here
// because #pointAt is private to the Editor. It is a DUPLICATE of a dozen
// lines, kept read-only on purpose: if the editor's rule changes, a remote
// caret lands one atom off, which is visible and harmless; reaching into the
// editor's privates to share it would couple a view to the editing loop.
//
// The peer's data is hostile; caretpos.ts validates it before anything here
// sees it, and names reach the page through textContent only.

import { isNoteAtom } from './render.ts';
import { registerPaginated } from './features.ts';
import { t } from './i18n.ts';
import { decodePeerCaret, safeColor, safeName } from './caretpos.ts';
import type { Store } from './store.ts';
import type { Peer } from './sync/session.ts';
import './carets.css';

/** How long a caret's name flag stays up after the caret last moved. */
export const FLAG_MS = 2000;

interface PeerSource {
  peers(): Peer[];
  onPeers(fn: () => void): () => void;
}

/** The DOM point `at` characters into a rendered block — editor.ts #pointAt's rule. */
function pointAt(block: HTMLElement, at: number): { node: Node; offset: number } {
  let count = 0;
  let last: { node: Node; offset: number } | null = null;
  const walk = (n: Node): { node: Node; offset: number } | null => {
    if (n.nodeType === 3) {
      const len = n.nodeValue!.length;
      if (count + len >= at) return { node: n, offset: at - count };
      count += len;
      last = { node: n, offset: len };
      return null;
    }
    if (n.nodeType === 1 && isNoteAtom(n as Element)) return null;
    for (const c of Array.from(n.childNodes)) { const r = walk(c); if (r) return r; }
    return null;
  };
  for (const c of Array.from(block.childNodes)) { const r = walk(c); if (r) return r; }
  return last ?? { node: block, offset: 0 };
}

const visible = (r: DOMRect) => r.width > 0 || r.height > 0;

/** Draws every peer's caret; returns a function that forces a redraw. */
export function mountCarets(session: PeerSource, store: Store, paper: HTMLElement): () => void {
  const wrap = paper.parentElement;
  if (!wrap) return () => {};
  const layer = document.createElement('div');
  layer.className = 't-carets';
  // runtime DOM: never written into a saved shell (PLATFORM §4)
  layer.setAttribute('data-bento-transient', '');
  layer.setAttribute('aria-hidden', 'true');
  wrap.appendChild(layer);

  // When each peer's caret last MOVED, so the flag fades after FLAG_MS of
  // stillness and comes back the moment they type.
  const moved = new Map<string, { key: string; t: number }>();
  let fade: ReturnType<typeof setTimeout> | null = null;
  let hoverX = -1e9, hoverY = -1e9;

  function draw() {
    const box = layer.getBoundingClientRect();
    const frag = document.createDocumentFragment();
    const now = Date.now();
    const live = new Set<string>();
    let nextFade = Infinity;
    for (const p of session.peers()) {
      const c = decodePeerCaret(p.sel, store.doc);
      if (!c) continue;
      const el = paper.querySelector<HTMLElement>(`[data-id="${CSS.escape(c.block)}"]`);
      if (!el) continue;
      live.add(p.actor);
      const key = `${c.block}:${c.at}:${c.to}`;
      const prev = moved.get(p.actor);
      if (!prev || prev.key !== key) moved.set(p.actor, { key, t: now });
      const since = now - (moved.get(p.actor)!.t);
      if (since < FLAG_MS) nextFade = Math.min(nextFade, FLAG_MS - since);

      const color = safeColor(p.color);
      const group = document.createElement('div');
      group.className = 't-rc' + (p.away ? ' away' : '');
      group.dataset.actor = p.actor.slice(0, 64);
      group.style.setProperty('--rc', color);

      const a = pointAt(el, c.at);
      const range = document.createRange();
      try { range.setStart(a.node, a.offset); } catch { continue; }
      if (c.to > c.at) {
        const b = pointAt(el, c.to);
        try { range.setEnd(b.node, b.offset); } catch { range.collapse(true); }
        for (const r of Array.from(range.getClientRects())) {
          if (!visible(r)) continue;
          const s = document.createElement('div');
          s.className = 't-rc-sel';
          s.style.cssText = `left:${r.left - box.left}px;top:${r.top - box.top}px;width:${r.width}px;height:${r.height}px`;
          group.appendChild(s);
        }
      }
      // The caret sits at the END of a selection, where a typing peer's
      // insertion point is. caret() reports a selection start-first, so this
      // is a convention rather than the peer's true focus end.
      const head = document.createRange();
      const h = pointAt(el, c.to);
      try { head.setStart(h.node, h.offset); head.collapse(true); } catch { continue; }
      let rect = Array.from(head.getClientRects()).find(visible) ?? head.getBoundingClientRect();
      if (!visible(rect)) {
        // An empty paragraph has no text node to measure: use the block's own
        // first line, at its start edge.
        const er = el.getBoundingClientRect();
        const lh = parseFloat(getComputedStyle(el).lineHeight) || 20;
        rect = new DOMRect(er.left + (parseFloat(getComputedStyle(el).paddingLeft) || 0), er.top, 0, Math.min(lh, er.height || lh));
      }
      const bar = document.createElement('div');
      bar.className = 't-rc-caret';
      const x = rect.left - box.left, y = rect.top - box.top;
      bar.style.cssText = `left:${x - 1}px;top:${y}px;height:${rect.height}px`;
      const flag = document.createElement('div');
      flag.className = 't-rc-flag';
      flag.textContent = safeName(p.name, t('Guest'));
      const near = Math.abs(hoverX - rect.left) < 14 && hoverY > rect.top - 18 && hoverY < rect.bottom + 4;
      if (since < FLAG_MS || near) flag.classList.add('on');
      bar.appendChild(flag);
      group.appendChild(bar);
      frag.appendChild(group);
    }
    for (const a of moved.keys()) if (!live.has(a)) moved.delete(a);
    layer.replaceChildren(frag);
    if (fade) clearTimeout(fade);
    fade = nextFade < Infinity ? setTimeout(redraw, nextFade + 20) : null;
  }

  // Coalesced: a remote change fires the store, the peers and a re-render in
  // one turn, and one draw serves them all. setTimeout rather than rAF —
  // rAF is throttled to nothing in a hidden tab, and a tab brought back
  // should not show carets from when it left.
  let pending: ReturnType<typeof setTimeout> | null = null;
  function redraw() {
    if (pending) return;
    pending = setTimeout(() => { pending = null; draw(); }, 0);
  }

  session.onPeers(redraw);
  store.on(redraw);
  registerPaginated(() => redraw());
  window.addEventListener('resize', redraw);
  wrap.addEventListener('mousemove', (e) => {
    hoverX = e.clientX; hoverY = e.clientY;
    if (layer.childElementCount) redraw();
  });
  wrap.addEventListener('mouseleave', () => { hoverX = hoverY = -1e9; redraw(); });
  redraw();
  return draw;
}
