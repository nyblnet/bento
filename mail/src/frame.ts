// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The second layer around message HTML (sanitize.ts is the first): an
// <iframe> with an EMPTY sandbox and its own Content-Security-Policy.
//
// An empty sandbox gives the frame no script, no forms, no popups, no way to
// navigate the window, and an opaque origin: even a frame that somehow ran
// script would share nothing with the app, which holds the mailbox. The price
// is that the app cannot reach in either. It cannot measure the content, so
// the frame has a fixed height and scrolls; it cannot see a click, so links
// in the frame carry no href at all and are listed by the reader instead,
// each with its destination. Never add a token to the sandbox to get either
// back: allow-same-origin puts message content on the mailbox's origin.

import { t } from './i18n.ts';
import type { SafeHtml } from './sanitize.ts';

// The first block is what a sender may not undo: the body stays a place Tab can
// stop at, and the ring stays on screen, whatever the message's own <style>
// says. An !important in a layer beats one outside any layer, however specific,
// and the sanitizer drops @layer. A transform and the like are on the list
// because they would tie the fixed ring to the page and scroll it away.
const FRAME_CSS = `
@layer keys{
html,body{display:block!important;visibility:visible!important;opacity:1!important;transform:none!important;translate:none!important;
rotate:none!important;scale:none!important;zoom:1!important;perspective:none!important;filter:none!important;backdrop-filter:none!important;
clip-path:none!important;mask:none!important;will-change:auto!important;contain:none!important;container-type:normal!important;
content-visibility:visible!important;animation:none!important;transition:none!important}
html::before,html::after{content:none!important}
body:focus{outline:none!important}
body:focus-visible::after{all:initial!important;content:""!important;display:block!important;position:fixed!important;inset:0!important;
z-index:2147483647!important;border:2px solid #2459c4!important;pointer-events:none!important}
}
html{color-scheme:light}
body{margin:0;padding:16px 20px;font:14px/1.5 system-ui,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;
color:#1e2a3a;background:#fff;overflow-wrap:anywhere}
img{max-width:100%;height:auto}
img[data-blocked]{display:inline-block;min-width:18px;min-height:18px;border:1px dashed #c3cad5;border-radius:4px;background:#f3f5f8}
blockquote{margin:0 0 0 .6em;padding-left:.9em;border-left:3px solid #d5dbe5;color:#4a5668}
pre{white-space:pre-wrap}
table{max-width:100%}
a[data-link]{color:#2459c4;text-decoration:underline}
a[data-link]::after{content:" [" attr(data-link) "]";font-size:.85em}
details[data-trim]{margin:10px 0}
details[data-trim]>summary{display:inline-block;list-style:none;cursor:pointer;padding:0 9px;border-radius:9px;
background:#e8ecf2;color:#4a5668;font-size:12px;line-height:18px;letter-spacing:1px}
details[data-trim]>summary::-webkit-details-marker{display:none}
details[data-trim]>summary:hover{background:#dde2ea}
details[data-trim]>summary:focus-visible{outline:2px solid #2459c4;outline-offset:2px}
details[data-trim][open]>summary{margin-bottom:8px}
`;

/** The policy the frame runs under. `remote` opens image loads and nothing else. */
export function framePolicy(remote: boolean): string {
  return `default-src 'none'; img-src data:${remote ? ' https: http:' : ''}; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'`;
}

const attr = (s: string): string => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

/** A sandboxed frame showing already-sanitized markup. The caller appends it. */
export function messageFrame(safe: SafeHtml, remote: boolean): HTMLIFrameElement {
  const frame = document.createElement('iframe');
  frame.className = 'm-frame';
  frame.setAttribute('sandbox', '');
  frame.setAttribute('referrerpolicy', 'no-referrer');
  frame.title = t('Message');
  // Reachable with Tab, so the arrow and page keys scroll a long message. Both
  // this and the body's own tabindex: Chrome gives a sandboxed frame a process
  // of its own, and Tab passes over such a frame unless something IN it takes
  // focus. Together they are one stop in every engine, never two. The focus is
  // inside the frame then, where no :focus rule of the app's page can see it,
  // so the ring is drawn in there (FRAME_CSS), over what is on screen.
  frame.tabIndex = 0;
  // Attribute text, assembled from fixed strings around the sanitized body.
  // The policy comes first, so it covers everything after it. A name lookup
  // for a link would tell its owner the message was opened, hence the second
  // meta. `<base target>` sends any navigation to a new window, which the
  // sandbox refuses.
  frame.srcdoc =
    `<!doctype html><html><head><meta charset="utf-8">` +
    `<meta http-equiv="Content-Security-Policy" content="${framePolicy(remote)}">` +
    `<meta http-equiv="x-dns-prefetch-control" content="off">` +
    `<base target="_blank"><style>${FRAME_CSS}</style></head><body tabindex="0" role="document" aria-label="${attr(frame.title)}">${safe.html}</body></html>`;
  return frame;
}
