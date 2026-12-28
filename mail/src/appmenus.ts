// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// What hangs off the bar: the File menu (on the wordmark), Save's caret, the
// Help menu, the shortcut sheet and Preferences. Slides' three kinds, kept
// apart the same way (DECISIONS 2026-10-30): Save ▾ holds only ways to SAVE;
// the wordmark's File menu is what acts on the DOCUMENT; the corner cluster
// is the APP, never the document.
//
// Every row is built with textContent. Nothing here reads message text.

import { el } from './chrome.ts';
import { t } from './i18n.ts';
import { openMenu, openDialog, type MenuItem } from './mail-ui.ts';
import { isEncryptionActive } from '../../kernel/src/save.ts';
import { setTheme, themeChoice, THEME_CHOICES, type ThemeChoice } from '../../kernel/src/theme.ts';
import { keyName, type Command, type CommandGroup } from './commands.ts';
import type { AppContext } from './ctx.ts';
import { undoSendPref } from './send.ts';
import { workHoursSection } from './workhours-ui.ts';
import { reminderPrefRow } from './meetings-ui.ts';
import { keyTipsPref } from './tips.ts';
import { swipePrefRows } from './touch.ts';
import { layoutPrefRows } from './layout.ts';
import { offlinePref } from './offline-ui.ts';
import { offlineEnabled } from './offline.ts';
import { nudgesPref } from './nudges-ui.ts';

const GROUPS: Array<[CommandGroup, () => string]> = [
  ['go', () => t('Move around')],
  ['triage', () => t('Act on a conversation')],
  ['write', () => t('Write')],
  ['calendar', () => t('Calendar')],
  ['app', () => t('App')],
  ['file', () => t('File')],
];

/** The kbd chips for one command. */
function chips(c: Command): HTMLElement {
  const box = el('span', 'm-keys');
  const keys = c.shown ? [c.shown, ...(c.keys ?? []).map(keyName)] : (c.keys ?? []).map(keyName);
  keys.forEach((k, i) => {
    if (i) box.append(el('span', 'm-keys-or', t('or')));
    box.append(el('kbd', 'm-kbd', k));
  });
  // a sequence reads "g then i" (goto.ts)
  if (c.seq?.length === 2) {
    if (keys.length) box.append(el('span', 'm-keys-or', t('or')));
    const s = el('span', 'm-keys-seq');
    s.setAttribute('aria-label', t('{first} then {second}', { first: keyName(c.seq[0]), second: keyName(c.seq[1]) }));
    s.append(el('kbd', 'm-kbd', keyName(c.seq[0])), el('span', 'm-keys-or', t('then')), el('kbd', 'm-kbd', keyName(c.seq[1])));
    box.append(s);
  }
  return box;
}

/** The search operators, as the sheet lists them. Words in quotes are typed as they are. */
const SEARCH_ROWS = (): Array<[string, string]> => [
  ['from:ana', t('From an address or name')],
  ['to:ben', t('To or copied to')],
  ['cc:mei', t('Copied to (bcc: for blind copies)')],
  ['subject:"board pack"', t('Words in the subject')],
  ['has:attachment', t('With attachments (has:invite for invitations)')],
  ['filename:pdf', t('An attachment named so (filename:"q3 report")')],
  ['is:unread', t('Unread (is:starred for starred)')],
  ['is:snoozed', t('Snoozed or waiting on a reply (is:later for Reply later)')],
  ['in:sent', t('In one folder (in:anywhere includes Trash)')],
  ['label:travel', t('With a label (label:"two words")')],
  ['list:news.example.org', t('From a mailing list')],
  ['note:budget', t('Words in your note on a conversation (has:note for every one with a note)')],
  ['after:2026-11-01', t('On or after a day (before: for earlier; 2026/11/01 also works)')],
  ['newer_than:7d', t('In the last days (d), weeks (w), months (m) or years (y); older_than: for earlier')],
  ['larger:5M', t('Bigger than a size (smaller:200K for less)')],
  ['-newsletter', t('Without a word')],
  ['from:ana OR from:bo', t('Either one (OR in capitals)')],
  ['{ana bo}', t('Any of these words')],
  ['(lisbon OR porto) -draft', t('Group words with brackets')],
];

/** The shortcut sheet: every keyed command, by group, and the search words. */
export function openShortcuts(ctx: AppContext): void {
  const body: HTMLElement[] = [];
  const grid = el('div', 'm-sheet');
  for (const [g, name] of GROUPS) {
    const cmds = ctx.commands.all().filter((c) => c.group === g && (c.keys?.length || c.shown || c.seq?.length));
    if (!cmds.length) continue;
    const sec = el('section', 'm-sheet-sec');
    sec.append(el('h3', 'm-sheet-head', name()));
    for (const c of cmds) {
      const row = el('div', 'm-sheet-row');
      row.append(el('span', 'm-sheet-label', c.label()), chips(c));
      sec.append(row);
    }
    grid.append(sec);
  }
  const search = el('section', 'm-sheet-sec m-sheet-search');
  search.append(el('h3', 'm-sheet-head', t('Search')));
  for (const [op, what] of SEARCH_ROWS()) {
    const row = el('div', 'm-sheet-row');
    row.append(el('span', 'm-sheet-label', what), el('code', 'm-sheet-op', op));
    search.append(row);
  }
  grid.append(search);
  body.push(grid);
  openDialog({ title: t('Keyboard shortcuts'), cls: 'm-sheet-dialog', body, actions: [], cancel: t('Close') });
}

const themeText = (c: ThemeChoice): string => ({ auto: t('Auto'), light: t('Light'), dark: t('Dark') })[c];

/** Preferences: how the app looks and reads for this viewer. Never in the file. */
/** `at`: open with the focus on that row. */
export function openPreferences(ctx: AppContext, at?: 'offline'): void {
  const rows: HTMLElement[] = [];

  const appearance = el('div', 'm-pref');
  appearance.append(el('span', 'm-pref-k', t('Appearance')));
  const seg = el('div', 'm-seg m-pref-seg');
  seg.setAttribute('role', 'radiogroup');
  seg.setAttribute('aria-label', t('Appearance'));
  const paint = () => {
    for (const b of seg.querySelectorAll<HTMLButtonElement>('button')) b.setAttribute('aria-checked', String(b.dataset.theme === themeChoice()));
  };
  for (const c of THEME_CHOICES) {
    const b = el('button', 'm-btn m-segbtn', themeText(c));
    b.type = 'button';
    b.dataset.theme = c;
    b.setAttribute('role', 'radio');
    b.title = c === 'auto' ? t('Follow the system setting') : themeText(c);
    b.addEventListener('click', () => { setTheme(c); paint(); });
    seg.append(b);
  }
  paint();
  appearance.append(seg);
  rows.push(appearance);

  const zone = el('div', 'm-pref');
  zone.append(el('label', 'm-pref-k', t('Time zone')));
  const pick = el('select', 'mv-input m-pref-zone');
  pick.setAttribute('aria-label', t('Time zone'));
  pick.title = t('Times in mail and the calendar are shown in this zone. Events keep their own.');
  const system = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  let chosen = '';
  try { chosen = localStorage.getItem('bento-mail-tz') ?? ''; } catch { /* private mode */ }
  const auto = el('option', '', t('This device ({zone})', { zone: system.replace(/_/g, ' ') }));
  auto.value = '';
  pick.append(auto);
  let zones: string[] = [];
  try { zones = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.('timeZone') ?? []; } catch { /* old engine */ }
  if (chosen && !zones.includes(chosen)) zones.unshift(chosen);
  for (const z of zones) {
    const o = el('option', '', z.replace(/_/g, ' '));
    o.value = z;
    pick.append(o);
  }
  pick.value = chosen;
  pick.addEventListener('change', () => {
    try {
      if (pick.value) localStorage.setItem('bento-mail-tz', pick.value);
      else localStorage.removeItem('bento-mail-tz');
    } catch { /* private mode */ }
    ctx.prefsChanged();
  });
  zone.append(pick);
  rows.push(zone);
  rows.push(nudgesPref(() => ctx.prefsChanged()));
  // reading pane, density, preview lines: shown live behind the dialog
  rows.push(...layoutPrefRows(), ...swipePrefRows(ctx), keyTipsPref());
  rows.push(workHoursSection(ctx));   // saved in the file, unlike the rows above

  // Accounts: where mail comes from. The sheet itself is accounts.ts.
  const accounts = el('div', 'm-pref');
  accounts.append(el('span', 'm-pref-k', t('Accounts')));
  const manage = el('button', 'm-btn m-pref-accounts', t('Manage accounts…'));
  manage.type = 'button';
  accounts.append(manage);
  rows.push(accounts);
  rows.push(undoSendPref());
  rows.push(reminderPrefRow());

  const snips = el('div', 'm-pref');
  snips.append(el('span', 'm-pref-k', t('Snippets and signatures')));
  const manageSnips = el('button', 'm-btn m-pref-btn', t('Manage…'));
  manageSnips.type = 'button';
  manageSnips.title = t('Kept in this file, so they travel with the mailbox');
  manageSnips.addEventListener('click', () => { ctx.commands.run('mail.snippets'); });
  snips.append(manageSnips);
  rows.push(snips);

  const offline = offlinePref();
  rows.push(offline.node);

  const dlg = openDialog({ title: t('Preferences'), cls: 'm-prefs', body: rows, actions: [], cancel: t('Done'), onClose: () => {
    offline.dispose();
    // opened from the bar's status, which is gone once the switch is off
    setTimeout(() => { if (document.activeElement === document.body) ctx.chrome.prefsBtn.focus(); }, 0);
  } });
  if (at === 'offline') { offline.box.focus(); offline.node.scrollIntoView({ block: 'center' }); }
  manage.addEventListener('click', () => { dlg.close(); ctx.commands.run('app.accounts'); });
}

/** About: what this file is. Only about. */
export function openAbout(): void {
  const p = (text: string) => el('p', 'mv-dialog-text', text);
  openDialog({
    title: t('About bento/mail'),
    body: [
      p(t('Mail and calendar in one file. The file you have open is the mailbox: it holds your messages and events with the app that reads them, so it opens anywhere, offline, with nothing installed and no account.')),
      p(t('Nothing is sent anywhere. Pictures and other remote content in messages stay blocked until you ask for them, and messages are shown in a sealed frame that runs no scripts.')),
    ],
    actions: [], cancel: t('Close'),
  });
}

/** The File menu, off the wordmark: what acts on the document. */
export function openFileMenu(ctx: AppContext, anchor: HTMLElement): void {
  const run = (id: string) => () => { ctx.commands.run(id); };
  // a crowded phone bar hides the Save caret (touch.css): its Save as is here then
  const caret = document.querySelector('.m-save-caret');
  const items: MenuItem[] = [
    ...(caret && getComputedStyle(caret).display === 'none' ? [{ label: t('Save as…'), icon: 'download', run: run('file.save-as') }] : []),
    { label: t('Import mail (.eml, .mbox)…'), icon: 'import', run: run('file.import-mail') },
    { label: t('Import calendar (.ics)…'), icon: 'calendar', run: run('file.import-ics') },
    { label: t('Export all mail (.mbox)'), icon: 'download', run: run('file.export-mbox'), tip: t('Every message except Trash and Spam, as one file any mail program imports') },
    { label: t('Export calendars (.ics)'), icon: 'download', run: run('file.export-ics') },
    // the password (safekeep.ts): set it, or change and remove it once set
    { label: isEncryptionActive() ? t('Change password…') : t('Set password…'), icon: 'lock', run: run('file.password'),
      tip: t('Encrypt the saved file: it opens only with the password') },
    ...(isEncryptionActive() ? [{ label: t('Remove password'), icon: 'lock', run: run('file.remove-password') }] : []),
    { label: t('Accounts…'), icon: 'mail', run: run('app.accounts'), tip: t('Connect a JMAP mail account, sign in again, or sync') },
    // also here: a meeting to join takes the status' place in a phone's bar
    ...(offlineEnabled() ? [{ label: t('Offline mode…'), icon: 'offline', run: run('app.offline'), tip: t('It is on. Open the switch in Preferences') }] : []),
    { label: t('Snippets and signatures…'), icon: 'edit', run: run('mail.snippets'), tip: t('Text to insert by typing ; and the signatures below what you write, kept in this file') },
    { label: t('Save as new mailbox…'), icon: 'download', run: run('file.handover'), tip: t('The conversations the list shows (this folder, label or search) as a mailbox file of their own') },
    { label: t('About bento/mail'), icon: 'info', run: run('app.about') },
  ];
  openMenu(anchor, items);
}

/** Save's caret: only ways to save. */
export function openSaveMenu(ctx: AppContext, anchor: HTMLElement): void {
  openMenu(anchor, [
    { label: t('Save'), icon: 'check', tip: t('Save (⌘S)'), run: () => { ctx.commands.run('file.save'); } },
    { label: t('Save as…'), icon: 'download', tip: t('Save as a new file (⇧⌘S)'), run: () => { ctx.commands.run('file.save-as'); } },
  ]);
}

/** Help: where to learn the app. */
export function openHelpMenu(ctx: AppContext, anchor: HTMLElement): void {
  openMenu(anchor, [
    { label: t('Keyboard shortcuts'), icon: 'keyboard', run: () => { ctx.commands.run('app.shortcuts'); } },
    { label: t('About bento/mail'), icon: 'info', run: () => { ctx.commands.run('app.about'); } },
  ]);
}
