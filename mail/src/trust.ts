// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Is this message who it says it is? Worked out locally, from the message and
// the file alone: no lookup, no network, nothing remembered. Pure, no DOM.
//
// Every input here was written by a stranger, the headers included, so:
//
//   - AUTHENTICATION RESULTS (RFC 8601) are believed from ONE header only. A
//     sender can write any number of Authentication-Results headers into its
//     own message, below the ones the receiving server adds. The header
//     believed is the TOPMOST one whose authserv-id belongs to one of the
//     viewer's own mail servers (an account's address or session host), and
//     with none of those, the topmost Authentication-Results header ONLY when
//     every Received header above it was added inside that same server's
//     organisation (its "by" host shares the authserv-id's domain, or is a
//     bare IP, as Gmail's internal hops are). A header below a hop from
//     anywhere else may have been written before the mail arrived, and is not
//     read at all. What is shown is "as reported by <authserv-id>", never
//     "verified": this app checks no signature itself.
//   - ABSENCE IS NOT FAILURE. Most local and mbox mail carries no results; a
//     message with none gets no warning for it.
//   - Strong findings (the reader's banner) are only these: DMARC fail as
//     reported by the believed header, a display name that names another
//     address, domain or well-known brand than the address it came from, a
//     sender domain that mixes alphabets or looks like (same skeleton as) a
//     domain the viewer writes to or a well-known brand, and a link whose
//     text is a web address on another site. Everything else is a quiet note.
//   - The output is data (kinds and values). The reader turns each into a
//     sentence through t() and sets it as TEXT.

import type { Address } from './mime.ts';
import { displayHost, inspectLink } from './sanitize.ts';

export interface AuthMethod { result: string; domain: string }
export interface AuthReport {
  /** the authserv-id of the header believed, '' when it named none */
  by: string;
  /** why it was believed: it names one of the viewer's servers, or by position */
  basis: 'receiver' | 'position';
  spf: AuthMethod | null;
  dkim: AuthMethod[];
  dmarc: AuthMethod | null;
  /** a passing DKIM signature's d= is in the From domain's organisation; null with no passing signature */
  aligned: boolean | null;
}

export type FindingKind =
  | 'dmarc'          // DMARC fail as reported
  | 'name-address'   // the display name holds another email address
  | 'name-domain'    // the display name names another domain
  | 'name-brand'     // the display name says a brand the address is not from
  | 'mixed-script'   // the sender's domain mixes alphabets in one label
  | 'lookalike'      // the sender's domain looks like a known one
  | 'link'           // a link's text is a web address on another site
  | 'idn'            // the sender's domain uses non-basic letters (note only)
  | 'name-generic'   // a first-time sender's name says bank, security team... (note only)
  | 'replyto'        // a first-time sender's replies go to another domain (note only)
  | 'link-quiet';    // a link's text names another domain, not as a web address (note only)

export interface Finding {
  kind: FindingKind;
  strong: boolean;
  /** values for the sentence: shown, domain, brand, like, word, host */
  vars: Record<string, string>;
}

export interface LinkFlag { index: number; claimed: string; host: string; strong: boolean }

export interface TrustInput {
  headers: Array<[string, string]>;
  from: Address | null;
  replyTo: Address[];
  /** the sanitizer's numbered links, in order */
  links: Array<{ href: string; text: string }>;
  /** no earlier mail from this address in the file */
  firstTime: boolean;
  /** domains the viewer has written to (from Sent), and their own */
  known: Iterable<string>;
  /** the viewer's own mail server domains (accounts' addresses and session hosts) */
  receivers?: Iterable<string>;
}

export interface TrustReport {
  auth: AuthReport | null;
  findings: Finding[];
  /** a finding strong enough for the banner */
  strong: boolean;
  links: LinkFlag[];
}

// ───────────────────────────────────────────────────────────── domains

const SLD = new Set(['co', 'com', 'net', 'org', 'gov', 'ac', 'edu', 'ne', 'or', 'go', 'ltd', 'plc']);

/** The registrable part of a host, by a short rule (no public suffix list):
 *  the last two labels, or three under co.uk-style second levels. */
export function orgDomain(host: string): string {
  const h = host.trim().toLowerCase().replace(/\.+$/, '');
  const l = h.split('.').filter(Boolean);
  if (l.length <= 2) return l.join('.');
  const n = l.length;
  return (l[n - 1].length === 2 && SLD.has(l[n - 2]) ? l.slice(n - 3) : l.slice(n - 2)).join('.');
}

export function domainOf(addr: string): string {
  const at = addr.lastIndexOf('@');
  return at < 0 ? '' : addr.slice(at + 1).trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
}

const CONFUSE: Record<string, string> = {
  // Cyrillic
  'а': 'a', 'в': 'b', 'е': 'e', 'ё': 'e', 'к': 'k', 'м': 'm', 'н': 'h', 'о': 'o', 'р': 'p', 'с': 'c', 'т': 't',
  'у': 'y', 'х': 'x', 'і': 'i', 'ї': 'i', 'ј': 'j', 'ӏ': 'l', 'ѕ': 's', 'ԁ': 'd', 'ԛ': 'q', 'ԝ': 'w', 'һ': 'h',
  'ь': 'b', 'ɡ': 'g',
  // Greek
  'α': 'a', 'β': 'b', 'ε': 'e', 'η': 'n', 'ι': 'i', 'κ': 'k', 'ν': 'v', 'ο': 'o', 'ρ': 'p', 'τ': 't', 'υ': 'u',
  'χ': 'x', 'ω': 'w',
  // Latin look-alikes and digits
  'ı': 'i', 'ł': 'l', 'ǀ': 'l', '0': 'o', '1': 'l', '|': 'l',
};

/** A crude visual skeleton: what a name looks like at a glance. Applied to
 *  both sides of a comparison, so its liberties only join names that look
 *  alike. Capital I reads as l; rn as m; vv as w. */
export function skeleton(s: string): string {
  let out = '';
  for (const ch of s.normalize('NFKC')) {
    if (ch === 'I') { out += 'l'; continue; }
    const low = ch.toLowerCase();
    out += CONFUSE[low] ?? low.normalize('NFD').replace(/\p{M}/gu, '');
  }
  return out.replace(/rn/g, 'm').replace(/vv/g, 'w').replace(/i/g, 'l');
}

function scriptsOf(label: string): Set<string> {
  const s = new Set<string>();
  for (const ch of label) {
    if (/\p{Script=Latin}/u.test(ch)) s.add('Latin');
    else if (/\p{Script=Cyrillic}/u.test(ch)) s.add('Cyrillic');
    else if (/\p{Script=Greek}/u.test(ch)) s.add('Greek');
  }
  return s;
}

// ───────────────────────────────────────────────────────────── brands

/** The most impersonated senders, and every domain they really send from.
 *  Kept short on purpose: data, not a reputation service. A name that says
 *  one of these, from an organisation not listed for it, is a strong finding. */
export const BRANDS: ReadonlyArray<{ name: string; words: string[]; domains: string[] }> = [
  { name: 'PayPal', words: ['paypal'], domains: ['paypal.com', 'paypal.me', 'paypal.co.uk', 'paypal.de', 'paypal.fr'] },
  { name: 'Apple', words: ['apple', 'icloud', 'itunes', 'app store'], domains: ['apple.com', 'icloud.com', 'me.com', 'mac.com'] },
  { name: 'Microsoft', words: ['microsoft', 'outlook', 'office 365', 'office365', 'onedrive', 'hotmail', 'xbox'], domains: ['microsoft.com', 'outlook.com', 'live.com', 'hotmail.com', 'office.com', 'office365.com', 'microsoftonline.com', 'xbox.com', 'skype.com'] },
  { name: 'Google', words: ['google', 'gmail', 'youtube'], domains: ['google.com', 'gmail.com', 'googlemail.com', 'youtube.com'] },
  { name: 'Amazon', words: ['amazon', 'aws'], domains: ['amazon.com', 'amazon.co.uk', 'amazon.de', 'amazon.fr', 'amazon.it', 'amazon.es', 'amazon.nl', 'amazon.ca', 'amazon.co.jp', 'amazon.in', 'amazon.com.au', 'amazon.com.br', 'amazon.com.mx', 'amazonaws.com'] },
  { name: 'Netflix', words: ['netflix'], domains: ['netflix.com'] },
  { name: 'Facebook', words: ['facebook', 'instagram', 'whatsapp'], domains: ['facebook.com', 'facebookmail.com', 'meta.com', 'instagram.com', 'whatsapp.com'] },
  { name: 'LinkedIn', words: ['linkedin'], domains: ['linkedin.com'] },
  { name: 'DocuSign', words: ['docusign'], domains: ['docusign.com', 'docusign.net'] },
  { name: 'DHL', words: ['dhl'], domains: ['dhl.com', 'dhl.de', 'dhl.co.uk'] },
];

/** Words a phisher puts in a name in place of a brand. A note only, and only
 *  for a first-time sender: a real bank's name says the bank. */
const GENERIC = ['bank', 'banking', 'security team', 'security alert', 'account team', 'it support', 'helpdesk', 'help desk', 'billing department', 'administrator', 'webmaster'];

const words = (s: string) => ` ${skeleton(s).replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;

export function brandIn(name: string): (typeof BRANDS)[number] | null {
  const w = words(name);
  for (const b of BRANDS) if (b.words.some((x) => w.includes(` ${skeleton(x)} `))) return b;
  return null;
}

const TLDS = 'com|net|org|io|co|info|biz|me|app|dev|us|uk|de|fr|nl|es|it|ca|au|ru|cn|xyz|online|site|top|support|help|link|page';
const NAME_ADDR = /[^\s<>"'(),;:@]+@((?:[a-z0-9-]+\.)+[a-z]{2,})/i;
const NAME_DOMAIN = new RegExp(`(?:^|[^a-z0-9.@-])((?:[a-z0-9-]+\\.)+(?:${TLDS}))(?![a-z0-9.-]*[a-z0-9])`, 'i');

// ───────────────────────────────────────────── Authentication-Results

function stripComments(s: string): string {
  let out = ''; let depth = 0; let quoted = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '\\') { if (!depth) out += s.slice(i, i + 2); i++; continue; }
    if (c === '"' && !depth) { quoted = !quoted; out += c; continue; }
    if (!quoted && c === '(') { depth++; continue; }
    if (!quoted && c === ')' && depth) { depth--; out += ' '; continue; }
    if (!depth) out += c;
  }
  return out;
}

export interface ParsedAuth { by: string; methods: Array<{ method: string; result: string; props: Record<string, string> }> }

/** One Authentication-Results value. Tolerant: what it cannot read it skips. */
export function parseAuthResults(value: string): ParsedAuth {
  const parts = stripComments(value.slice(0, 8192)).replace(/\s+/g, ' ').split(';').map((x) => x.trim());
  let by = '';
  let i = 0;
  // "authserv-id [version]"; Microsoft's own header has none and starts with a method
  if (parts.length && !/^[a-z0-9_-]+(?:\/\d+)?\s*=/i.test(parts[0])) { by = (parts[0].split(' ')[0] ?? '').toLowerCase(); i = 1; }
  const methods: ParsedAuth['methods'] = [];
  for (; i < parts.length && methods.length < 50; i++) {
    const seg = parts[i];
    const m = /^([a-z0-9_-]+)(?:\/\d+)?\s*=\s*([a-z0-9_-]+)(.*)$/i.exec(seg);
    if (!m) continue;
    const props: Record<string, string> = {};
    for (const p of m[3].matchAll(/([a-z0-9_-]+(?:\.[a-z0-9_-]+)?)\s*=\s*("(?:[^"\\]|\\.)*"|[^\s]+)/gi)) {
      props[p[1].toLowerCase()] = p[2].replace(/^"|"$/g, '');
    }
    methods.push({ method: m[1].toLowerCase(), result: m[2].toLowerCase(), props });
  }
  return { by, methods };
}

const IPISH = /^\[?(?:[0-9.]+|[0-9a-f]*:[0-9a-f:.]*)\]?$/i;

/** The one Authentication-Results header to believe, or null (see the header). */
export function believedAuth(headers: Array<[string, string]>, receivers: Iterable<string> = []): { parsed: ParsedAuth; basis: AuthReport['basis'] } | null {
  const own = new Set([...receivers].map((r) => orgDomain(r)).filter(Boolean));
  const list = headers.map(([n, v]) => [n.toLowerCase(), v] as const);
  if (own.size) {
    for (const [n, v] of list) {
      if (n !== 'authentication-results') continue;
      const parsed = parseAuthResults(v);
      if (parsed.by && own.has(orgDomain(parsed.by))) return { parsed, basis: 'receiver' };
    }
  }
  const at = list.findIndex(([n]) => n === 'authentication-results');
  if (at < 0) return null;
  const parsed = parseAuthResults(list[at][1]);
  const org = parsed.by ? orgDomain(parsed.by) : '';
  for (let i = 0; i < at; i++) {
    if (list[i][0] !== 'received') continue;
    if (!org) return null;
    const m = /\bby\s+([^\s;()]+)/i.exec(list[i][1]);
    const host = m ? m[1].toLowerCase() : '';
    if (!host || IPISH.test(host)) continue;
    if (orgDomain(host) !== org) return null;
  }
  return { parsed, basis: 'position' };
}

export function authReport(headers: Array<[string, string]>, fromDomain: string, receivers: Iterable<string> = []): AuthReport | null {
  const got = believedAuth(headers, receivers);
  if (!got) return null;
  const { parsed, basis } = got;
  const pick = (name: string, prop: string[]): AuthMethod | null => {
    const m = parsed.methods.find((x) => x.method === name);
    if (!m) return null;
    let domain = '';
    for (const p of prop) if (m.props[p]) { domain = domainOf(m.props[p]) || m.props[p].toLowerCase(); break; }
    return { result: m.result, domain };
  };
  const dkim = parsed.methods.filter((x) => x.method === 'dkim').map((m) => ({
    result: m.result,
    domain: (m.props['header.d'] ?? (m.props['header.i'] ? domainOf(m.props['header.i']) : '')).toLowerCase(),
  }));
  if (!parsed.methods.length) return null;
  const fromOrg = orgDomain(fromDomain);
  const passing = dkim.filter((d) => d.result === 'pass' && d.domain);
  return {
    by: parsed.by, basis,
    spf: pick('spf', ['smtp.mailfrom', 'smtp.helo']),
    dkim,
    dmarc: pick('dmarc', ['header.from']),
    aligned: passing.length ? passing.some((d) => fromOrg !== '' && orgDomain(d.domain) === fromOrg) : null,
  };
}

// ───────────────────────────────────────────────────────────── links

const LINK_CLAIM = /^\s*(https?:\/\/|www\.)?((?:[a-z0-9-]+\.)+[a-z]{2,})(?:[/:?#]\S*)?\s*$/i;

/** A link whose text is itself an address on another organisation's site.
 *  Strong when the text is written as a web address (scheme or www.) or
 *  names a known domain; a bare other domain is a quiet flag (newsletters
 *  route their footers through a click counter). */
export function linkFlag(href: string, text: string, known: Set<string>): Omit<LinkFlag, 'index'> | null {
  const m = LINK_CLAIM.exec(text);
  if (!m) return null;
  const rep = inspectLink(href, text);
  if (!rep.host || rep.scheme === 'mailto') return null;
  const claimed = m[2].toLowerCase().replace(/^www\./, '');
  if (orgDomain(claimed) === orgDomain(rep.host)) return null;
  const strong = !!m[1] || known.has(orgDomain(claimed));
  return { claimed, host: rep.host, strong };
}

// ───────────────────────────────────────────────────────────── the report

export function assessTrust(input: TrustInput): TrustReport {
  const findings: Finding[] = [];
  const add = (kind: FindingKind, strong: boolean, vars: Record<string, string>) => findings.push({ kind, strong, vars });
  const addr = input.from?.addr ?? '';
  const name = (input.from?.name ?? '').slice(0, 300);
  const fromDomain = domainOf(addr);
  const fromOrg = orgDomain(fromDomain);
  const shownDomain = displayHost(fromDomain);

  const known = new Set<string>();
  for (const d of input.known) { const o = orgDomain(d); if (o) known.add(o); }
  const brandDomains = new Set(BRANDS.flatMap((b) => b.domains));

  // 1. authentication, as reported
  const auth = fromDomain ? authReport(input.headers, fromDomain, input.receivers) : null;
  if (auth?.dmarc?.result === 'fail') add('dmarc', true, { domain: shownDomain, by: auth.by });

  // 2. the display name
  if (name && fromOrg) {
    const a = NAME_ADDR.exec(name);
    const d = a ? null : NAME_DOMAIN.exec(name);
    const brand = brandIn(name);
    if (a && orgDomain(a[1]) !== fromOrg) add('name-address', true, { shown: a[0], domain: shownDomain });
    else if (d && orgDomain(d[1]) !== fromOrg) add('name-domain', true, { shown: d[1], domain: shownDomain });
    else if (brand && !brand.domains.includes(fromOrg) && !brand.domains.includes(fromDomain)) add('name-brand', true, { brand: brand.name, domain: shownDomain });
    else if (!brand && input.firstTime) {
      const w = words(name);
      const g = GENERIC.find((x) => w.includes(` ${skeleton(x)} `));
      if (g) add('name-generic', false, { word: g, domain: shownDomain });
    }
  }

  // 3. the sender's domain itself
  if (fromOrg) {
    const shownOrg = orgDomain(shownDomain);
    const mixed = shownDomain.split('.').some((l) => scriptsOf(l).size > 1);
    if (mixed) add('mixed-script', true, { domain: shownDomain });
    let like = '';
    if (!known.has(fromOrg) && !brandDomains.has(fromOrg) && shownOrg.split('.')[0].length >= 4) {
      const sk = skeleton(shownOrg);
      for (const k of [...known, ...brandDomains]) {
        if (k !== fromOrg && skeleton(k) === sk) { like = k; break; }
      }
    }
    if (like) add('lookalike', true, { domain: shownDomain, like });
    else if (!mixed && shownDomain !== fromDomain) add('idn', false, { domain: shownDomain });
  }

  // 4. replies elsewhere, from someone new
  if (input.firstTime && fromOrg) {
    const other = input.replyTo.find((r) => { const o = orgDomain(domainOf(r.addr)); return o && o !== fromOrg; });
    if (other) add('replyto', false, { shown: other.addr, domain: shownDomain });
  }

  // 5. links that name one site and open another
  const allKnown = new Set([...known, ...brandDomains]);
  const links: LinkFlag[] = [];
  input.links.forEach((l, index) => {
    const f = linkFlag(l.href, l.text, allKnown);
    if (f) links.push({ index, ...f });
  });
  const strongLink = links.find((l) => l.strong);
  if (strongLink) add('link', true, { shown: strongLink.claimed, host: displayHost(strongLink.host) });
  else if (links.length) add('link-quiet', false, { shown: links[0].claimed, host: displayHost(links[0].host) });

  return { auth, findings, strong: findings.some((f) => f.strong), links };
}
