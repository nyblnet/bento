// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Offline mode in the mail app's own words. The switch is the kernel's
// (net.ts): viewer state, shared by every Bento page of this origin, and mail
// has none of its own. The kernel refuses and cuts what goes through
// netFetch(). What it cannot see is here or beside its callers: a page the
// person opens in a tab (webActions, below) and the pictures a message's frame
// loads (mail-reader.ts).

import { t } from './i18n.ts';
import { el } from './chrome.ts';
import type { AppContext } from './ctx.ts';
import { offlineEnabled, startNetGuard } from '../../kernel/src/net.ts';
import type { DialogAction } from './mail-ui.ts';
import { outgoing, HeldTokenError } from './outgoing.ts';
import { copyText } from './mailctx.ts';

export { offlineEnabled, onOfflineSwitch } from '../../kernel/src/net.ts';

let ctx: AppContext | null = null;
/** Once, at boot: whom to tell. The kernel starts watching other tabs at a
 *  page's first request; mail follows the switch before it has made one. */
export function mountOffline(c: AppContext): void { ctx = c; startNetGuard(); }

/**
 * The end of a dialog that opens `url` in a tab: its own button, or, with
 * offline mode on, a line saying links are off and Copy address instead (as
 * bento/slides refuses a link in a show). `again` shows the dialog anew: the
 * switch may go on, in another tab, while it is open.
 */
export function webActions(url: string, open: Omit<DialogAction, 'run'>, again: () => void): { note: HTMLElement[]; actions: DialogAction[] } {
  if (offlineEnabled()) {
    return {
      note: [el('p', 'mv-dialog-text mv-link-off', t('Links are off in offline mode. You can copy the address instead.'))],
      actions: [{ label: t('Copy address'), kind: 'primary', run: () => copyUrl(url) }],
    };
  }
  return {
    note: [],
    actions: [{ ...open, run: () => {
      // once this dialog has closed, or its closing takes the focus from the new one
      if (offlineEnabled()) setTimeout(again, 0); else window.open(url, '_blank', 'noopener,noreferrer');
    } }],
  };
}

function copyUrl(url: string): void {
  if (!ctx) return;
  const c = ctx;
  // the clipboard is a way out of the app: checked like every other (outgoing.ts)
  let out: string;
  try { out = outgoing('part', url, 'web address'); } catch (e) {
    if (!(e instanceof HeldTokenError)) throw e;
    c.toast(t('Not copied. A sign-in token is in this address.'));
    return;
  }
  void copyText(out).then((ok) => c.toast(ok ? t('Address copied') : t('Could not copy. The address is {address}', { address: out })));
}
