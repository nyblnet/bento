// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The mail view's right-click menus (ctxmenu.ts draws them): on a
// conversation in the list, on a message in the reader, and on a folder or a
// label in the sidebar. Opened by a right-click, a long press, or the menu key
// / Shift+F10 (the `mail.menu` command).
//
// THE TARGET IS EXPLICIT AND STATED. A menu acts on the row it was opened on,
// which is not necessarily the conversation under the cursor or the one open
// in the reader: right-clicking another row neither moves the cursor nor
// changes what is open. The row is outlined while its menu is open and the
// menu's first line names it (its subject), so what the verbs act on is never
// a guess. The rows run the view's commands by id (commands.ts), pointed at
// that conversation for the length of one run (`host.on`), so a menu row and
// its key can never do two different things.

import { t } from './i18n.ts';
import { openCtxMenu, cmdItem, pointUnder, wireContextMenu, type CtxItem } from './ctxmenu.ts';
import type { AppContext } from './ctx.ts';
import type { Thread, ThreadMessage } from './thread.ts';
import { exportOut, type MenuItem } from './mail-ui.ts';
import type { Command } from './commands.ts';

export interface MailMenuHost {
  ctx: AppContext;
  /** the whole mail view: the menus are wired on it */
  view: HTMLElement;
  rowsBox: HTMLElement;
  readPane: HTMLElement;
  side: HTMLElement;
  threadOf(key: string): Thread | undefined;
  cursorThread(): Thread | null;
  /** the subject the row shows */
  subject(th: Thread): string;
  openedThread(): Thread | null;
  /** the message the reader has focused, in the open conversation */
  focusedMessage(): ThreadMessage | null;
  /** run `fn` with commands acting on `th` (and on `msg`, when given) */
  on(th: Thread, msg: ThreadMessage | null, fn: () => void): void;
  setSeen(th: Thread, seen: boolean): void;
  starred(th: Thread): boolean;
  moveChoices(th: Thread): MenuItem[];
  labelChoices(th: Thread): MenuItem[];
  /** picking several: whether this list can, whether it is, and do or undo it */
  pick: { can(): boolean; has(th: Thread): boolean; toggle(th: Thread): void };
  exportEml(item: ThreadMessage): void;
  /** the message's source, in its own window */
  source(item: ThreadMessage): void;
  /** folder or label: how many unread, and mark them all read */
  unreadIn(kind: 'folder' | 'label', id: string): number;
  markAllRead(kind: 'folder' | 'label', id: string): void;
  renameLabel(id: string): void;
  deleteLabel(id: string): void;
}

const fromMenu = (items: MenuItem[]): CtxItem[] => items.map((m) => ({ label: m.label, dot: m.dot, checked: m.checked, run: m.run }));

export function wireMailMenus(host: MailMenuHost): void {
  const { ctx } = host;
  const cmds = ctx.commands;

  /** the row is outlined while its menu is open */
  const mark = (node: HTMLElement | null) => {
    node?.classList.add('mv-ctx-target');
    return () => node?.classList.remove('mv-ctx-target');
  };

  function rowMenu(th: Thread, x: number, y: number, row: HTMLElement | null): boolean {
    const all = th.items.filter((it) => !it.msg.flags.draft);
    const unread = all.some((it) => !it.msg.flags.seen);
    const last = th.items[th.items.length - 1];
    const run = (id: string, label?: string, off?: string, danger?: boolean): CtxItem => {
      const item = cmdItem(cmds, id, { label, off, danger });
      if (item === 'sep' || item.disabled) return item;
      return { ...item, run: () => host.on(th, null, () => { cmds.run(id); }) };
    };
    const inArchive = th.items.every((it) => it.folder.role === 'archive');
    const items: CtxItem[] = [
      run('mail.open', t('Open')),
      ...(host.pick.can() ? [{ label: host.pick.has(th) ? t('Unselect') : t('Select'), run: () => host.pick.toggle(th) }] : []),
      'sep',
      run('mail.reply'), run('mail.reply-all'), run('mail.forward'),
      'sep',
      run('mail.archive', undefined, inArchive ? t('Already in Archive') : ''),
      unread
        ? { label: t('Mark as read'), disabled: all.length ? undefined : t('Drafts are never unread'), run: () => host.setSeen(th, true) }
        : run('mail.unread', undefined, all.length ? '' : t('Drafts are never unread')),
      run('mail.star', host.starred(th) ? t('Remove star') : t('Add star')),
      { label: t('Label'), sub: () => fromMenu(host.labelChoices(th)) },
      { label: t('Move to'), sub: () => fromMenu(host.moveChoices(th)) },
      'sep',
      { label: t('Export .eml'), run: () => host.exportEml(last) },
      'sep',
      run('mail.delete', undefined, '', true),
    ];
    const unmark = mark(row);
    return !!openCtxMenu(x, y, items, {
      title: host.subject(th),
      returnFocus: host.rowsBox,
      onClose: unmark,
    });
  }

  function messageMenu(th: Thread, item: ThreadMessage, x: number, y: number, card: HTMLElement | null): boolean {
    const run = (id: string, label?: string): CtxItem => {
      const it = cmdItem(cmds, id, { label });
      if (it === 'sep' || it.disabled) return it;
      return { ...it, run: () => host.on(th, item, () => { cmds.run(id); }) };
    };
    const from = item.msg.sum.from;
    const items: CtxItem[] = [
      run('mail.reply'), run('mail.reply-all'), run('mail.forward'),
      'sep',
      { label: t('View source'), run: () => host.source(item) },
      { label: t('Export .eml'), run: () => host.exportEml(item) },
      'sep',
      {
        label: t('Copy address of sender'),
        disabled: from ? undefined : t('This message names no sender address'),
        run: () => {
          // the clipboard is a way out of the app: checked like every other (outgoing.ts)
          const out = exportOut(ctx, from, 'sender address');
          if (out === null) return;
          void copyText(out).then((ok) => ctx.toast(ok ? t('Copied {address}', { address: out }) : t('Could not copy. The address is {address}', { address: out })));
        },
      },
    ];
    const unmark = mark(card);
    const who = item.msg.sum.fromName || from || t('(no sender)');
    return !!openCtxMenu(x, y, items, { title: t('Message from {name}', { name: who }), onClose: unmark });
  }

  function sideMenu(kind: 'folder' | 'label', id: string, name: string, x: number, y: number, node: HTMLElement): boolean {
    const unread = host.unreadIn(kind, id);
    const items: CtxItem[] = [
      { label: t('Mark all as read'), disabled: unread ? undefined : t('Nothing unread here'), run: () => host.markAllRead(kind, id) },
    ];
    if (kind === 'label') {
      items.push('sep',
        { label: t('Rename…'), run: () => host.renameLabel(id) },
        { label: t('Delete label'), danger: true, run: () => host.deleteLabel(id) });
    }
    const unmark = mark(node);
    return !!openCtxMenu(x, y, items, { title: name, returnFocus: node, onClose: unmark });
  }

  /** The menu for whatever `target` is, at (x, y); false when it is nothing of ours. */
  function openAt(target: HTMLElement, x: number, y: number): boolean {
    const row = target.closest<HTMLElement>('.mv-row');
    if (row?.dataset.key && host.rowsBox.contains(row)) {
      const th = host.threadOf(row.dataset.key);
      return th ? rowMenu(th, x, y, row) : false;
    }
    const card = target.closest<HTMLElement>('.mv-msg');
    if (card?.dataset.id && host.readPane.contains(card)) {
      const th = host.openedThread();
      const item = th?.items.find((it) => it.msg.id === card.dataset.id);
      // text selected in the header is the browser's to copy
      if (!th || !item || String(getSelection() ?? '') !== '') return false;
      return messageMenu(th, item, x, y, card);
    }
    const sideItem = target.closest<HTMLElement>('.mv-side-item');
    if (sideItem && host.side.contains(sideItem)) {
      const name = sideItem.querySelector('.mv-side-name')?.textContent ?? '';
      if (sideItem.dataset.folder) return sideMenu('folder', sideItem.dataset.folder, name, x, y, sideItem);
      if (sideItem.dataset.label) return sideMenu('label', sideItem.dataset.label, name, x, y, sideItem);
    }
    return false;
  }

  wireContextMenu(host.view, openAt);

  /** The keyboard's menu: on what has focus, else the conversation under the cursor, else the open message. */
  function fromKeyboard(): boolean {
    const focus = document.activeElement as HTMLElement | null;
    if (focus && host.side.contains(focus) && focus.closest('.mv-side-item')) {
      const p = pointUnder(focus);
      return openAt(focus, p.x, p.y);
    }
    const opened = host.openedThread();
    if (opened && host.readPane.contains(focus)) {
      const item = host.focusedMessage();
      const card = item ? host.readPane.querySelector<HTMLElement>(`.mv-msg[data-id="${CSS.escape(item.msg.id)}"]`) : null;
      if (item && card) { const p = pointUnder(card); return messageMenu(opened, item, p.x, p.y, card); }
    }
    const th = host.cursorThread() ?? opened;
    if (th) {
      const row = host.rowsBox.querySelector<HTMLElement>(`.mv-row[data-key="${CSS.escape(th.id)}"]`);
      if (row && row.offsetParent) { const p = pointUnder(row); return rowMenu(th, p.x, p.y, row); }
      const item = host.focusedMessage();
      const card = item ? host.readPane.querySelector<HTMLElement>(`.mv-msg[data-id="${CSS.escape(item.msg.id)}"]`) : null;
      if (opened && item && card) { const p = pointUnder(card); return messageMenu(opened, item, p.x, p.y, card); }
    }
    return false;
  }

  const menuCmd: Command = {
    id: 'mail.menu', group: 'triage', view: 'mail',
    label: () => t('Open the menu for this conversation'),
    keys: ['ContextMenu', 'F10'], shown: '⇧F10',
    enabled: () => !!(host.cursorThread() ?? host.openedThread()) || !!(document.activeElement as HTMLElement | null)?.closest?.('.mv-side-item'),
    run: () => { fromKeyboard(); },
  };
  cmds.add(menuCmd);
}

/** Put text on the clipboard; true when it got there. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // no clipboard permission (a file:// page, an older engine): the old way
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.append(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { ok = false; }
    ta.remove();
    return ok;
  }
}
