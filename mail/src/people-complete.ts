// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Address autocomplete for the composer's To and Cc lines.
//
// The field stays a plain line of text (`Name <addr>, other@x`), so pasting,
// editing and the existing parse are untouched. As the fragment after the last
// comma or semicolon is typed, a listbox under the field offers the people the
// file knows (people.ts), best first. ↓ ↑ move, Enter or Tab take one, Esc
// closes the list (and only the list: the composer stays open).
//
// Accessible as an ARIA 1.2 combobox: the input owns the listbox
// (aria-controls), says whether it is open (aria-expanded), and names the
// option under the cursor (aria-activedescendant); focus never leaves it.
//
// Names come from mail anyone could have sent. They are shown with
// textContent only; the matched part is a <mark> element holding text, never
// markup. A pick is taken on click, never on press: a finger that lands on the
// list to scroll it must not choose anyone.

import './people.css';
import { el } from './chrome.ts';
import { t } from './i18n.ts';
import type { Store } from './store.ts';
import { suggest, addressText, peopleOf, type Suggestion } from './people.ts';
import { parseAddressList } from './mime.ts';

let seq = 0;

/** Text with [start, end) wrapped in <mark>. Text nodes only. */
export function marked(text: string, at: [number, number] | null, cls: string): HTMLElement {
  const span = el('span', cls);
  if (!at || at[0] < 0 || at[1] > text.length) { span.textContent = text; return span; }
  if (at[0] > 0) span.append(text.slice(0, at[0]));
  span.append(el('mark', 'mv-ac-hit', text.slice(at[0], at[1])));
  if (at[1] < text.length) span.append(text.slice(at[1]));
  return span;
}

/** Where the fragment being typed starts: after the last separator before the caret. */
function fragmentStart(value: string, caret: number): number {
  const before = value.slice(0, caret);
  return Math.max(before.lastIndexOf(','), before.lastIndexOf(';')) + 1;
}

export function attachAutocomplete(input: HTMLInputElement, store: Store, me: () => string[], label: string): void {
  const id = `mv-ac-${++seq}`;
  const list = el('div', 'mv-ac');
  list.id = id;
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-label', t('Suggestions for {field}', { field: label }));
  list.hidden = true;
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-expanded', 'false');
  input.setAttribute('aria-controls', id);
  input.setAttribute('aria-label', label);

  let items: Suggestion[] = [];
  let active = -1;

  function close() {
    if (list.hidden && !items.length) return;
    items = [];
    active = -1;
    list.hidden = true;
    list.replaceChildren();
    list.remove();
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
  }

  function place() {
    const r = input.closest('.mv-field')?.getBoundingClientRect() ?? input.getBoundingClientRect();
    const ir = input.getBoundingClientRect();
    const w = Math.min(Math.max(ir.width, 280), innerWidth - 16);
    list.style.left = `${Math.max(8, Math.min(ir.left, innerWidth - w - 8))}px`;
    list.style.width = `${w}px`;
    list.style.top = `${r.bottom + 2}px`;
    list.style.maxHeight = `${Math.max(120, innerHeight - r.bottom - 12)}px`;
  }

  function paintActive() {
    Array.from(list.children).forEach((n, i) => n.setAttribute('aria-selected', String(i === active)));
    if (active >= 0) {
      const opt = list.children[active] as HTMLElement;
      input.setAttribute('aria-activedescendant', opt.id);
      opt.scrollIntoView?.({ block: 'nearest' });
    } else input.removeAttribute('aria-activedescendant');
  }

  function update() {
    const caret = input.selectionStart ?? input.value.length;
    const start = fragmentStart(input.value, caret);
    const frag = input.value.slice(start, caret);
    if (!frag.trim() || caret !== (input.selectionEnd ?? caret)) { close(); return; }
    // the people already in this line are not offered again
    const already = new Set(parseAddressList(input.value.slice(0, start) + input.value.slice(caret)).map((a) => a.addr));
    items = suggest(peopleOf(store, me()), frag, 8, already);
    if (!items.length) { close(); return; }
    active = 0;
    list.replaceChildren();
    items.forEach((s, i) => {
      const opt = el('div', 'mv-ac-opt');
      opt.id = `${id}-${i}`;
      opt.setAttribute('role', 'option');
      if (s.person.name) opt.append(marked(s.person.name, s.nameAt, 'mv-ac-name'));
      opt.append(marked(s.person.addr, s.addrAt, s.person.name ? 'mv-ac-addr' : 'mv-ac-name'));
      // keep focus (and the caret) in the field
      opt.addEventListener('mousedown', (e) => e.preventDefault());
      opt.addEventListener('click', () => take(i));
      list.append(opt);
    });
    if (!list.isConnected) document.body.append(list);
    list.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    place();
    paintActive();
  }

  function take(i: number) {
    const s = items[i];
    if (!s) return;
    const caret = input.selectionStart ?? input.value.length;
    const start = fragmentStart(input.value, caret);
    let end = caret;
    // the rest of the fragment after the caret goes too, up to the next separator
    while (end < input.value.length && input.value[end] !== ',' && input.value[end] !== ';') end++;
    const head = input.value.slice(0, start);
    const lead = head && !/\s$/.test(head) ? ' ' : '';
    const ins = `${lead}${addressText(s.person.name, s.person.addr)}, `;
    const tail = input.value.slice(end).replace(/^[,;]\s*/, '');
    input.value = head + ins + tail;
    const at = head.length + ins.length;
    input.setSelectionRange(at, at);
    close();
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }

  input.addEventListener('input', () => update());
  input.addEventListener('blur', () => close());
  input.addEventListener('keydown', (e) => {
    if (e.isComposing || list.hidden || !items.length) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); active = (active + 1) % items.length; paintActive(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); active = (active - 1 + items.length) % items.length; paintActive(); }
    else if ((e.key === 'Enter' || e.key === 'Tab') && !e.shiftKey && active >= 0) {
      e.preventDefault();
      e.stopPropagation();
      take(active);
    } else if (e.key === 'Escape') {
      // the list only: the composer stays open
      e.preventDefault();
      e.stopPropagation();
      close();
    }
  });
  const onResize = () => {
    if (!input.isConnected) { removeEventListener('resize', onResize); close(); return; }
    if (!list.hidden) place();
  };
  addEventListener('resize', onResize);
}
