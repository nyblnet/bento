// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// List-Unsubscribe (RFC 2369) and List-Unsubscribe-Post (RFC 8058), read from
// a message's headers. Pure: no DOM, no network. scripts/test-mail-trackers.ts
// is its rig; mail-privacy.ts is what the reader does with the answer.
//
// The headers are written by whoever sent the message, so every value is
// hostile and is read strictly:
//
//   - only the first List-Unsubscribe header counts, only its first ten
//     <angle-bracketed> URIs, each at most 2,048 characters;
//   - a web address must be absolute http(s), with no name or password before
//     the host, no port but the scheme's own, and a host that is a public name
//     (not a number, not .localhost, .local, .internal and the like) of
//     letters, digits, hyphens and dots;
//   - a mailto: must name exactly one plain address; only its subject and body
//     are kept (no cc, bcc or other headers), each capped;
//   - one-click (RFC 8058) needs https AND a List-Unsubscribe-Post header
//     whose value is exactly "List-Unsubscribe=One-Click". http is never
//     one-click: it is offered as a page to open, with the usual warning.
//
// What a person is shown of a web address is its HOST, never the path.

export interface UnsubWeb {
  /** the normalized address */
  url: string;
  /** its host, lower case, as shown */
  host: string;
  /** RFC 8058: may be POSTed to, with nothing but the one-click body */
  oneClick: boolean;
  secure: boolean;
}

export interface UnsubMail {
  /** the one address the request goes to */
  to: string;
  subject: string;
  body: string;
}

export interface Unsubscribe {
  web: UnsubWeb | null;
  mail: UnsubMail | null;
  /** what the reader offers first: one-click, else email, else a page */
  best: 'oneClick' | 'mail' | 'web';
}

const MAX_URIS = 10;
const MAX_URI = 2048;
const MAX_HEADER = 16_384;
export const ONE_CLICK_BODY = 'List-Unsubscribe=One-Click';

const HOST = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,62}$/;
/** Names that only mean something on this machine or its own network
 *  (RFC 6761 .localhost, RFC 6762 .local, RFC 8375 .home.arpa, ICANN's
 *  .internal, and the private names in common use): a header must not aim a
 *  request at a device beside the reader. */
const LOCAL = /\.(?:localhost|local|internal|lan|home|corp|arpa)$/;
const ADDR = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,62}$/i;

/** The URIs between angle brackets, in order. Comments and stray text between
 *  them are ignored; whitespace inside one (folding) is removed. */
export function listUris(value: string): string[] {
  const v = value.length > MAX_HEADER ? value.slice(0, MAX_HEADER) : value;
  const out: string[] = [];
  let i = 0;
  while (out.length < MAX_URIS) {
    const a = v.indexOf('<', i);
    if (a < 0) break;
    const b = v.indexOf('>', a + 1);
    if (b < 0) break;
    const uri = v.slice(a + 1, b).replace(/[\s]+/g, '');
    if (uri && uri.length <= MAX_URI) out.push(uri);
    i = b + 1;
  }
  return out;
}

/** A web address that passes every rule above, or null. */
export function webUri(uri: string): { url: string; host: string; secure: boolean } | null {
  if (!/^https?:\/\//i.test(uri) || /[\u0000-\u0020\u007f-\u009f\\]/.test(uri)) return null;
  let u: URL;
  try { u = new URL(uri); } catch { return null; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  if (u.username || u.password || u.port) return null;
  const host = u.hostname.toLowerCase();
  if (!HOST.test(host) || LOCAL.test(host)) return null;
  return { url: u.href, host, secure: u.protocol === 'https:' };
}

/** A mailto: that names one plain address, or null. */
export function mailUri(uri: string): UnsubMail | null {
  if (!/^mailto:/i.test(uri) || /[\u0000-\u0020\u007f-\u009f\\]/.test(uri)) return null;
  const rest = uri.slice(7);
  const q = rest.indexOf('?');
  const dec = (s: string): string | null => { try { return decodeURIComponent(s); } catch { return null; } };
  const to = dec(q < 0 ? rest : rest.slice(0, q));
  if (!to || !ADDR.test(to)) return null;
  let subject = '';
  let body = '';
  if (q >= 0) {
    for (const pair of rest.slice(q + 1).split('&')) {
      const eq = pair.indexOf('=');
      const k = (eq < 0 ? pair : pair.slice(0, eq)).toLowerCase();
      const val = dec((eq < 0 ? '' : pair.slice(eq + 1)).replace(/\+/g, '%20'));
      if (val == null) return null;
      // a line break in a subject would be a header of its own
      if (k === 'subject') subject = val.replace(/[\r\n\t]+/g, ' ').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 200);
      else if (k === 'body') body = val.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').slice(0, 2000);
    }
  }
  return { to: to.toLowerCase(), subject, body };
}

const header = (headers: ReadonlyArray<readonly [string, string]>, name: string): string | null => {
  for (const [k, v] of headers) if (k.toLowerCase() === name) return v;
  return null;
};

/** How this message says to unsubscribe, or null when it does not (or says
 *  nothing usable). */
export function listUnsubscribe(headers: ReadonlyArray<readonly [string, string]>): Unsubscribe | null {
  const value = header(headers, 'list-unsubscribe');
  if (value == null) return null;
  const post = (header(headers, 'list-unsubscribe-post') ?? '').trim();
  const oneClickAsked = post === ONE_CLICK_BODY;
  let web: UnsubWeb | null = null;
  let mail: UnsubMail | null = null;
  for (const uri of listUris(value)) {
    if (!mail && /^mailto:/i.test(uri)) { mail = mailUri(uri); continue; }
    const w = webUri(uri);
    if (!w) continue;
    const oneClick = w.secure && oneClickAsked;
    // the first https beats an http; a one-click https beats both
    if (!web || (oneClick && !web.oneClick) || (w.secure && !web.secure && !web.oneClick)) web = { ...w, oneClick };
  }
  if (!web && !mail) return null;
  const best = web?.oneClick ? 'oneClick' : mail ? 'mail' : 'web';
  return { web, mail, best };
}
