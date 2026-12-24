// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Which images in a message exist only to report that it was opened. Pure:
// no DOM, no network, no storage. scripts/test-mail-trackers.ts is its rig.
//
// An image is a tracker when
//
//   - its size says so: 2px or less both ways (width/height attributes, or
//     the same in its style), or it is hidden (display:none,
//     visibility:hidden). Nobody is meant to see it, so it can only report;
//   - or its address does: a host on the list below, which serves nothing
//     but open pixels, or a path that is a known pixel shape. Matched on the
//     host name and path text only. Nothing is looked up, ever.
//
// A tracker is never loaded, not even after the reader allows remote images
// for a message (sanitize.ts drops it before the frame sees it). The list is
// short on purpose: a host that also serves the pictures in a newsletter
// (mcusercontent.com, hubspotusercontent) is NOT here, or allowing images
// would show a broken newsletter. Only addresses that track and do nothing
// else are named.

export type TrackerReason = 'pixel' | 'hidden' | 'host' | 'path';

export interface TrackerHit {
  /** who runs it, as a person knows the company ('Mailchimp'); '' when unknown */
  name: string;
  /** the host the image would have been fetched from (lower case) */
  host: string;
  why: TrackerReason;
}

interface Rule {
  name: string;
  /** the host or a parent domain: `list-manage.com` covers `us1.list-manage.com` */
  hosts: string[];
  /** when present, the path (with query) must match too */
  path?: RegExp;
}

/** Hosts and paths of well-known email-tracking services. Edit with care:
 *  every entry must track and serve nothing a reader wants to see. */
const RULES: Rule[] = [
  { name: 'Mailchimp', hosts: ['list-manage.com'], path: /^\/track\//i },
  { name: 'Mailchimp', hosts: ['mandrillapp.com'], path: /^\/track\//i },
  { name: 'SendGrid', hosts: ['sendgrid.net'], path: /^\/(?:wf\/open|trk|mpss\/o)/i },
  { name: 'HubSpot', hosts: ['hubspotemail.net', 'hubspotlinks.com', 'hubspotfree.net', 'hubspotstarter.net', 'track.hubspot.com', 'hs-analytics.net'] },
  { name: 'Mailgun', hosts: ['mailgun.org', 'mailgun.net'], path: /^\/o\//i },
  { name: 'Klaviyo', hosts: ['klaviyomail.com', 'klclick.com', 'klclick1.com', 'klclick2.com', 'klclick3.com'] },
  { name: 'Klaviyo', hosts: ['klaviyo.com'], path: /^\/open\//i },
  // Marketing Cloud serves newsletter pictures from image.*.exct.net and
  // image.exacttarget.com, and Pardot from go.pardot.com: only the open
  // pixel's path, and Pardot's tracking host, are named
  { name: 'Salesforce', hosts: ['exct.net', 'exacttarget.com'], path: /^\/open\.aspx/i },
  { name: 'Salesforce', hosts: ['pi.pardot.com', 'salesforceiq.com'] },
  { name: 'Google Analytics', hosts: ['google-analytics.com'] },
  { name: 'DoubleClick', hosts: ['doubleclick.net'] },
  { name: 'Mixpanel', hosts: ['mixpanel.com'], path: /^\/track/i },
  { name: 'Customer.io', hosts: ['customeriomail.com', 'track.customer.io'] },
  { name: 'Intercom', hosts: ['via.intercom.io', 'intercom-mail.com'] },
  { name: 'Substack', hosts: ['eotrx.substackcdn.com'] },
  { name: 'Substack', hosts: ['substack.com'], path: /^\/o\//i },
  { name: 'Constant Contact', hosts: ['rs6.net'], path: /^\/on\.jsp/i },
  { name: 'Campaign Monitor', hosts: ['createsend1.com', 'cmail19.com', 'cmail20.com'], path: /^\/t\//i },
  { name: 'Brevo', hosts: ['sendibt2.com', 'sendibt3.com', 'sendibw.com', 'sendibm1.com'] },
  { name: 'Postmark', hosts: ['pstmrk.it'] },
  { name: 'Marketo', hosts: ['mktoresp.com', 'mktdns.com'] },
  { name: 'Iterable', hosts: ['links.iterable.com'], path: /^\/(?:e|o)\//i },
  { name: 'Braze', hosts: ['appboy.com', 'braze.com'], path: /\/open/i },
  { name: 'Mailtrack', hosts: ['mailtrack.io'] },
  { name: 'Yesware', hosts: ['t.yesware.com'] },
  { name: 'Mixmax', hosts: ['track.mixmax.com', 'email.mixmax.com'] },
  { name: 'Streak', hosts: ['mailfoogae.appspot.com'] },
  { name: 'Superhuman', hosts: ['r.superhuman.com'] },
  { name: 'Polymail', hosts: ['share.polymail.io'] },
  { name: 'Mailgun', hosts: [], path: /^\/o\/[A-Za-z0-9_=-]{24,}/ },   // its customers' own "email." hosts, below
];

/** Pixel shapes any service may use, from any host. Named '' (unknown). */
const PIXEL_PATHS = /(?:^|\/)(?:track\/open|wf\/open|open\.(?:php|aspx|gif)|pixel\.(?:gif|png)|beacon\.(?:gif|png)|o\.gif|t\.gif)(?:[?/]|$)/i;

const MAX_URL = 4096;

function suffix(host: string, of: string): boolean {
  return host === of || host.endsWith(`.${of}`);
}

/** The host and path of an absolute http(s) address, or null. No lookups. */
function split(url: string): { host: string; path: string } | null {
  if (typeof url !== 'string') return null;
  let u: URL;
  try { u = new URL(url.trim()); } catch { return null; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  // A long address is still judged by its host: padding the query must not
  // carry a known tracker past the list. Only the path text is capped.
  return { host: u.hostname.toLowerCase().replace(/\.$/, ''), path: `${u.pathname}${u.search}`.slice(0, MAX_URL) };
}

/** The service behind a tracking address, from its host and path alone:
 *  `{ name }` (name '' for a known pixel shape from an unknown host), or null
 *  when nothing marks it as a tracker. */
export function trackerAt(url: string): { name: string; host: string } | null {
  const s = split(url);
  if (!s) return null;
  for (const r of RULES) {
    if (!r.hosts.length) {
      // Mailgun open pixels come from the sender's own "email." subdomain
      if (/^email\./.test(s.host) && r.path?.test(s.path)) return { name: r.name, host: s.host };
      continue;
    }
    if (r.hosts.some((h) => suffix(s.host, h)) && (!r.path || r.path.test(s.path))) return { name: r.name, host: s.host };
  }
  if (PIXEL_PATHS.test(s.path)) return { name: '', host: s.host };
  return null;
}

const dim = (v: string | null | undefined): number => {
  if (v == null) return NaN;
  const m = /^\s*(\d+(?:\.\d+)?)\s*(?:px)?\s*$/.exec(v);
  return m ? Number(m[1]) : NaN;
};

export interface ImageAttrs {
  width?: string | null;
  height?: string | null;
  /** the style attribute as written */
  style?: string | null;
}

/** Tiny or hidden: an image nobody is meant to see. */
export function invisible(a: ImageAttrs): TrackerReason | null {
  const w = dim(a.width);
  const h = dim(a.height);
  if (w <= 2 && h <= 2) return 'pixel';
  const style = (a.style ?? '').toLowerCase().slice(0, 4000);
  const sw = /(?:^|;)\s*width\s*:\s*([^;]+)/.exec(style);
  const sh = /(?:^|;)\s*height\s*:\s*([^;]+)/.exec(style);
  if (sw && sh && dim(sw[1]) <= 2 && dim(sh[1]) <= 2) return 'pixel';
  if (/display\s*:\s*none|visibility\s*:\s*hidden/.test(style)) return 'hidden';
  return null;
}

/** Is this remote image a tracker, and whose? null when it is an ordinary image. */
export function classifyImage(url: string, attrs: ImageAttrs): TrackerHit | null {
  const known = trackerAt(url);
  if (known && known.name) return { name: known.name, host: known.host, why: 'host' };
  const hidden = invisible(attrs);
  const host = known?.host ?? split(url)?.host ?? '';
  if (hidden) return { name: '', host, why: hidden };
  if (known) return { name: '', host, why: 'path' };
  return null;
}

/** The distinct names, in the order first seen, and how many were unnamed. */
export function trackerNames(hits: readonly TrackerHit[]): { names: string[]; unnamed: number } {
  const names: string[] = [];
  let unnamed = 0;
  for (const h of hits) {
    if (!h.name) unnamed++;
    else if (!names.includes(h.name)) names.push(h.name);
  }
  return { names, unnamed };
}
