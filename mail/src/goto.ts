// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// GO-TO SEQUENCES: g then i (Inbox), s (Starred), t (Sent), d (Drafts),
// a (Archive), l (a label, picked by typing), f (a folder, likewise),
// c (Calendar), m (Mail). The rules of a sequence are in keyseq.ts; this
// module is what a person sees while one is half typed (a hint at the bottom
// listing the second keys, gone after the wait runs out) and the mail view's
// go-to commands, built from what the mail view hands over so mailview.ts
// only adds one line.
//
// Every name shown is set with textContent: folder and label names can come
// from mail a stranger wrote.

import './goto.css';
import { el } from './chrome.ts';
import { t } from './i18n.ts';
import { hex } from './mail-ui.ts';
import { KeySeq, TIMEOUT } from './keyseq.ts';
import { openPicker, pickerText } from './picker.ts';
import type { Command, Commands } from './commands.ts';
import type { AppContext, ViewName } from './ctx.ts';
import type { Folder, FolderRole, Label } from './model.ts';

export interface SeqKeys {
  /** One keydown. True when it was a sequence key (handled; prevent its default). */
  key(e: KeyboardEvent, view: ViewName): boolean;
  /** Stop waiting for a second key (typing, a modifier, a dialog). */
  cancel(): void;
}

/** Wire sequences into the app's keydown, with the hint. */
export function mountKeySeq(commands: Commands): SeqKeys {
  const seq = new KeySeq(() => commands.all());
  const hint = el('div', 'm-seqhint');
  hint.setAttribute('role', 'status');
  hint.hidden = true;
  document.body.append(hint);
  let timer = 0;

  const hide = () => { clearTimeout(timer); hint.hidden = true; hint.replaceChildren(); };
  const cancel = () => { seq.cancel(); hide(); };
  const show = (prefix: string, next: Command[]) => {
    hint.replaceChildren(el('kbd', 'm-kbd', prefix), el('span', 'm-seqhint-dash', '—'));
    next.forEach((c, i) => {
      if (i) hint.append(el('span', 'm-seqhint-sep', '·'));
      const item = el('span', 'm-seqhint-item');
      item.append(el('kbd', 'm-kbd', c.seq![1]), el('span', '', (c.short ?? c.label)()));
      hint.append(item);
    });
    hint.hidden = false;
    clearTimeout(timer);
    timer = window.setTimeout(cancel, TIMEOUT);
  };
  addEventListener('blur', cancel);

  return {
    cancel,
    key(e, view) {
      const r = seq.feed(e.key, view, e.repeat);
      if (r.kind === 'pass') return false;
      if (r.kind === 'wait') { if (r.prefix === e.key && !e.repeat) show(r.prefix, r.next); return true; }
      hide();
      if (r.kind === 'run' && (!r.cmd.enabled || r.cmd.enabled())) r.cmd.run();
      return true;
    },
  };
}

/** What the mail view hands over for its go-to commands. */
export interface MailGo {
  folders(): Folder[];
  labels(): Label[];
  folderName(f: Folder): string;
  folderIcon(f: Folder): string;
  /** show one folder or label's list, closing any open conversation */
  showFolder(id: string): void;
  showLabel(id: string): void;
  /** show a search's results, the words in the search field */
  showSearch(text: string): void;
  /** open the next (1) or previous (-1) conversation in the list */
  step(by: number): void;
}

export function mailGoCommands(ctx: AppContext, go: MailGo): Command[] {
  const byRole = (r: FolderRole) => go.folders().find((f) => f.role === r);
  const toRole = (r: FolderRole) => () => { const f = byRole(r); if (f) { ctx.show('mail'); go.showFolder(f.id); } };
  const role = (id: string, r: FolderRole, key: string, label: () => string, short: () => string): Command =>
    ({ id, group: 'go', label, short, seq: ['g', key], enabled: () => !!byRole(r), run: toRole(r) });
  return [
    role('mail.go-inbox', 'inbox', 'i', () => t('Go to Inbox'), () => t('Inbox')),
    { id: 'mail.go-starred', group: 'go', label: () => t('Go to Starred'), short: () => t('Starred'), seq: ['g', 's'],
      run: () => { ctx.show('mail'); go.showSearch('is:starred'); } },
    role('mail.go-sent', 'sent', 't', () => t('Go to Sent'), () => t('Sent')),
    role('mail.go-drafts', 'drafts', 'd', () => t('Go to Drafts'), () => t('Drafts')),
    role('mail.go-archive', 'archive', 'a', () => t('Go to Archive'), () => t('Archive')),
    { id: 'mail.go-label', group: 'go', label: () => t('Go to a label…'), short: () => t('Label…'), seq: ['g', 'l'],
      run: () => {
        ctx.show('mail');
        openPicker({ ...pickerText.label(), items: go.labels().map((l) => ({ id: l.id, label: l.name, dot: hex(l.color) || '#6F7785' })), pick: (id) => go.showLabel(id) });
      } },
    { id: 'mail.go-folder', group: 'go', label: () => t('Go to a folder…'), short: () => t('Folder…'), seq: ['g', 'f'],
      run: () => {
        ctx.show('mail');
        openPicker({ ...pickerText.folder(), items: go.folders().map((f) => ({ id: f.id, label: go.folderName(f), icon: go.folderIcon(f) })), pick: (id) => go.showFolder(id) });
      } },
    { id: 'mail.next-open', group: 'go', label: () => t('Open the next conversation'), keys: [']'], view: 'mail', run: () => go.step(1) },
    { id: 'mail.prev-open', group: 'go', label: () => t('Open the previous conversation'), keys: ['['], view: 'mail', run: () => go.step(-1) },
  ];
}
