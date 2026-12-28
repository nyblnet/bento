// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The calendar's right-click menu (ctxmenu.ts draws it), on an event in the
// month, week or agenda: Edit, Duplicate, Export .ics, Delete. Opened by a
// right-click, a long press, or the menu key / Shift+F10 on a focused event
// (the `cal.menu` command). The menu names the event it acts on at its top.
//
// Every change is one store.commit, so ⌘Z takes back what a row did.

import { t } from './i18n.ts';
import { openCtxMenu, pointUnder, wireContextMenu, type CtxItem } from './ctxmenu.ts';
import type { AppContext } from './ctx.ts';

export interface CalMenuHost<I> {
  ctx: AppContext;
  root: HTMLElement;
  /** the occurrence an event element shows; undefined for anything else */
  itemOf(node: HTMLElement): I | undefined;
  titleOf(item: I): string;
  edit(item: I): void;
  duplicate(item: I): void;
  remove(item: I): void;
  exportIcs(item: I): void;
}

export function wireCalendarMenus<I>(host: CalMenuHost<I>): void {
  const eventAt = (target: HTMLElement): { node: HTMLElement; item: I } | null => {
    const node = target.closest<HTMLElement>('.cal-ev');
    const item = node && host.root.contains(node) ? host.itemOf(node) : undefined;
    return node && item ? { node, item } : null;
  };

  function open(node: HTMLElement, item: I, x: number, y: number): boolean {
    node.classList.add('cal-ctx-target');
    const items: CtxItem[] = [
      { label: t('Edit'), hint: '↵', run: () => host.edit(item) },
      { label: t('Duplicate'), run: () => host.duplicate(item) },
      { label: t('Export .ics'), run: () => host.exportIcs(item) },
      'sep',
      { label: t('Delete'), danger: true, run: () => host.remove(item) },
    ];
    return !!openCtxMenu(x, y, items, {
      title: host.titleOf(item),
      returnFocus: node,
      onClose: () => node.classList.remove('cal-ctx-target'),
    });
  }

  wireContextMenu(host.root, (target, x, y) => {
    const hit = eventAt(target);
    return hit ? open(hit.node, hit.item, x, y) : false;
  });

  const focused = () => {
    const a = document.activeElement as HTMLElement | null;
    return a?.closest ? eventAt(a) : null;
  };
  host.ctx.commands.add({
    id: 'cal.menu', group: 'calendar', view: 'calendar',
    label: () => t('Open the menu for this event'),
    keys: ['ContextMenu', 'F10'], shown: '⇧F10',
    enabled: () => !!focused(),
    run: () => {
      const hit = focused();
      if (!hit) return;
      const p = pointUnder(hit.node);
      open(hit.node, hit.item, p.x, p.y);
    },
  });
}
