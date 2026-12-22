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
//     own message, below the ones the receiving server adds. Only the TOPMOST
//     Authentication-Results header is ever read, never one lower down, even
//     one that names the viewer's own domain: a sender can write that name
//     too. It is believed when its authserv-id belongs to one of the viewer's
//     own mail servers (an account's address or session host), or when every
//     Received header above it was added inside that same server's
//     organisation (its "by" host shares the authserv-id's domain, or is a
//     bare IP beside one that does, as Gmail's internal hops are). A header
//     below a hop from anywhere else may have been written before the mail
//     arrived, and is not read at all. What is shown is "as reported by
//     <authserv-id>", never "verified": this app checks no signature itself.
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
  /** DMARC failed, and the domain's own policy asks for no action */
  lenient: boolean;
}

export type FindingKind =
  | 'dmarc'          // DMARC fail as reported
  | 'dmarc-list'     // the same, on a mailing list, where the domain asks for no action (note only)
  | 'name-via'       // "someone@else via List", from the list's own domain (note only)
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

/** A value from the message, fit to show in a sentence: characters that draw
 *  nothing or reorder the line become visible, and a long one keeps its end
 *  (the end of a domain is the part that says whose it is). */
function plain(s: string): string {
  const v = s.length > 120 ? `\u2026${s.slice(-119)}` : s;
  return v.replace(/[\p{Cf}\p{Cc}\u2028\u2029]/gu, '\uFFFD');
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
  for (const ch of s.normalize('NFKC').replace(/\p{Cf}/gu, '')) {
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
  { name: 'PayPal', words: ['paypal'], domains: ['paypal.com', 'paypal.me', 'paypal.co.uk', 'paypal.de', 'paypal.fr', 'paypal.it', 'paypal.es', 'paypal.nl', 'paypal.at', 'paypal.be', 'paypal.ch', 'paypal.ca', 'paypal.com.au'] },
  { name: 'Apple', words: ['apple', 'icloud', 'itunes', 'app store'], domains: ['apple.com', 'icloud.com', 'me.com', 'mac.com'] },
  { name: 'Microsoft', words: ['microsoft', 'outlook team', 'outlook web access', 'office 365', 'office365', 'onedrive', 'hotmail', 'xbox'], domains: ['microsoft.com', 'outlook.com', 'live.com', 'hotmail.com', 'office.com', 'office365.com', 'microsoftonline.com', 'xbox.com', 'skype.com', 'sharepoint.com', 'sharepointonline.com', 'aka.ms'] },
  { name: 'Google', words: ['google', 'gmail', 'youtube'], domains: ['google.com', 'gmail.com', 'googlemail.com', 'youtube.com', 'youtu.be', 'g.co'] },
  { name: 'Amazon', words: ['amazon', 'aws'], domains: ['amazon.com', 'amazon.co.uk', 'amazon.de', 'amazon.fr', 'amazon.it', 'amazon.es', 'amazon.nl', 'amazon.ca', 'amazon.co.jp', 'amazon.in', 'amazon.com.au', 'amazon.com.br', 'amazon.com.mx', 'amazon.com.be', 'amazon.se', 'amazon.pl', 'amazon.sg', 'amazon.ae', 'amazon.com.tr', 'amazonaws.com', 'signin.aws'] },
  { name: 'Netflix', words: ['netflix'], domains: ['netflix.com'] },
  { name: 'Facebook', words: ['facebook', 'instagram', 'whatsapp'], domains: ['facebook.com', 'facebookmail.com', 'fb.com', 'fb.me', 'meta.com', 'metamail.com', 'instagram.com', 'whatsapp.com'] },
  { name: 'LinkedIn', words: ['linkedin'], domains: ['linkedin.com'] },
  { name: 'DocuSign', words: ['docusign'], domains: ['docusign.com', 'docusign.net'] },
  { name: 'DHL', words: ['dhl'], domains: ['dhl.com', 'dhl.de', 'dhl.co.uk'] },
];

const BRAND_DOMAINS: ReadonlySet<string> = new Set(BRANDS.flatMap((b) => b.domains));

/** Pages every newsletter's footer links to. In bulk mail these are ordinary
 *  links; in the sender's name they are brands like any other. */
const SOCIAL: ReadonlySet<string> = new Set(['facebook.com', 'instagram.com', 'whatsapp.com', 'linkedin.com', 'youtube.com', 'youtu.be']);

/** The same organisation, or two domains of one listed brand (amazon.com and
 *  amazon.de, youtube.com and youtu.be). */
function sameOwner(a: string, b: string): boolean {
  return a === b || BRANDS.some((x) => x.domains.includes(a) && x.domains.includes(b));
}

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

/** Split at semicolons outside quotes: smtp.mailfrom="a; dmarc=pass"@evil is
 *  one value the sender chose, not a result the server reported. */
function splitResults(s: string): string[] {
  const out: string[] = []; let from = 0; let quoted = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '\\') i++;
    else if (c === '"') quoted = !quoted;
    else if (c === ';' && !quoted) { out.push(s.slice(from, i)); from = i + 1; }
  }
  out.push(s.slice(from));
  return out;
}

export interface ParsedAuth { by: string; methods: Array<{ method: string; result: string; props: Record<string, string> }> }

/** One Authentication-Results value. Tolerant: what it cannot read it skips. */
export function parseAuthResults(value: string): ParsedAuth {
  const parts = splitResults(stripComments(value.slice(0, 8192)).replace(/\s+/g, ' ')).map((x) => x.trim());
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
    for (const p of m[3].matchAll(/(?<![a-z0-9_.-])([a-z0-9_-]+(?:\.[a-z0-9_-]+)?)\s*=\s*("(?:[^"\\]|\\.)*"|[^\s]+)/gi)) {
      props[p[1].toLowerCase()] = p[2].replace(/^"|"$/g, '');
    }
    methods.push({ method: m[1].toLowerCase(), result: m[2].toLowerCase(), props });
  }
  return { by, methods };
}

const IPISH = /^\[?(?:[0-9.]+|[0-9a-f]*:[0-9a-f:.]*)\]?$/i;

/** The host a Received header says it was added "by", '' when it names none.
 *  The word after "from" is the sender's own greeting, so it is stepped over:
 *  a machine that greets as "by" does not get to choose. */
function hopHost(value: string): string {
  const w = stripComments(value.slice(0, 8192)).split(/[\s;]+/).filter(Boolean);
  let i = 0;
  if (w[0]?.toLowerCase() === 'from') i = w[1]?.toLowerCase() === 'by' && w[2]?.toLowerCase() !== 'by' ? 1 : 2;
  while (i < w.length && w[i].toLowerCase() !== 'by') i++;
  return (w[i + 1] ?? '').toLowerCase();
}

/** The one Authentication-Results header to believe, or null (see the header). */
export function believedAuth(headers: Array<[string, string]>, receivers: Iterable<string> = []): { parsed: ParsedAuth; basis: AuthReport['basis']; value: string } | null {
  const at = headers.findIndex(([n]) => n.toLowerCase() === 'authentication-results');
  if (at < 0) return null;
  const value = headers[at][1];
  const parsed = parseAuthResults(value);
  const org = parsed.by ? orgDomain(parsed.by) : '';
  if (org) for (const r of receivers) if (orgDomain(r) === org) return { parsed, basis: 'receiver', value };
  let hops = 0; let named = 0;
  for (let i = 0; i < at; i++) {
    if (headers[i][0].toLowerCase() !== 'received') continue;
    hops++;
    const host = hopHost(headers[i][1]);
    if (!org || !host) return null;
    if (IPISH.test(host)) continue;
    if (orgDomain(host) !== org) return null;
    named++;
  }
  // only bare addresses above it: nothing says whose they are
  if (hops && !named) return null;
  return { parsed, basis: 'position', value };
}

/** A reported DMARC fail where the domain itself asks receivers to do nothing
 *  (p=none): Gmail says so in a comment, others in a property. */
function asksNothing(value: string, parsed: ParsedAuth): boolean {
  const v = value.slice(0, 8192);
  if (/\bdmarc=fail ?\(p=(?:reject|quarantine)\b/i.test(v)) return false;
  if (/\bdmarc=fail ?\(p=none\b/i.test(v)) return true;
  const m = parsed.methods.find((x) => x.method === 'dmarc' && x.result === 'fail');
  return !!m && [m.props.action, m.props['policy.published-domain-policy'], m.props['policy.dmarc']].some((x) => x?.toLowerCase() === 'none');
}

export function authReport(headers: Array<[string, string]>, fromDomain: string, receivers: Iterable<string> = []): AuthReport | null {
  const got = believedAuth(headers, receivers);
  if (!got) return null;
  const { parsed, basis } = got;
  const pick = (name: string, prop: string[]): AuthMethod | null => {
    // reported twice: the failure counts
    const all = parsed.methods.filter((x) => x.method === name);
    const m = all.find((x) => x.result === 'fail') ?? all[0];
    if (!m) return null;
    let domain = '';
    for (const p of prop) if (m.props[p]) { domain = domainOf(m.props[p]) || m.props[p].toLowerCase(); break; }
    return { result: m.result, domain: plain(domain) };
  };
  const dkim = parsed.methods.filter((x) => x.method === 'dkim').map((m) => ({
    result: m.result,
    domain: (m.props['header.d'] ?? (m.props['header.i'] ? domainOf(m.props['header.i']) : '')).toLowerCase().slice(-255),
  }));
  if (!parsed.methods.length) return null;
  const fromOrg = orgDomain(fromDomain);
  const passing = dkim.filter((d) => d.result === 'pass' && d.domain);
  return {
    by: plain(parsed.by), basis, lenient: asksNothing(got.value, parsed),
    spf: pick('spf', ['smtp.mailfrom', 'smtp.helo']),
    dkim: dkim.map((d) => ({ result: d.result, domain: plain(d.domain) })),
    dmarc: pick('dmarc', ['header.from']),
    aligned: passing.length ? passing.some((d) => fromOrg !== '' && orgDomain(d.domain) === fromOrg) : null,
  };
}

// ───────────────────────────────────────────────────────────── links

/** Mail filters and a few sites wrap every link in their own address, with the
 *  real one inside. Compare what the text says with where it ends up. */
function unwrap(href: string): string {
  let at = href;
  for (let i = 0; i < 3; i++) {
    let next = '';
    try {
      const u = new URL(at);
      const h = u.hostname;
      if (h.endsWith('.safelinks.protection.outlook.com')) next = u.searchParams.get('url') ?? '';
      else if (h === 'urldefense.proofpoint.com') next = decodeURIComponent((u.searchParams.get('u') ?? '').replace(/-/g, '%').replace(/_/g, '/'));
      else if (h === 'urldefense.com') next = /^\/v3\/__(.+?)__;/.exec(u.pathname + u.search)?.[1] ?? '';
      else if (h === 'www.google.com' && u.pathname === '/url') next = u.searchParams.get('q') ?? u.searchParams.get('url') ?? '';
      else if (h === 'l.facebook.com') next = u.searchParams.get('u') ?? '';
      if (!/^https?:\/\//i.test(next)) return at;
      new URL(next);
    } catch { return at; }
    at = next;
  }
  return at;
}

/** Bare file names people use as link text; not a claim about a site. */
const FILE_NAME = /\.(?:pdf|docx?|xlsx?|pptx?|html?|zip|png|jpe?g|gif|txt|csv|md|js|ts|py|sh)$/i;

const LINK_CLAIM = /^\s*[<[("'\u2018\u201c]?\s*(https?:\/\/|www\.)?((?:[a-z0-9-]+\.)+[a-z]{2,})(?:[/:?#@]\S*)?[>\])"'\u2019\u201d]?\s*$/i;

/** A link whose text is itself an address on another organisation's site.
 *  Strong when the text is written as a web address (scheme or www.) or
 *  names a known domain; a bare other domain is a quiet flag (newsletters
 *  route their footers through a click counter). So is the SENDER'S OWN
 *  site through a click counter (text www.shop.example from shop.example),
 *  unless that site is a listed brand's: the name the text gives is the
 *  sender's, and a spoofed From is the DMARC and name findings' job. */
export function linkFlag(href: string, text: string, known: Set<string>, fromOrg = '', brands: ReadonlySet<string> = BRAND_DOMAINS): Omit<LinkFlag, 'index'> | null {
  const m = LINK_CLAIM.exec(text.normalize('NFKC').replace(/\p{Cf}/gu, ''));
  if (!m) return null;
  const bare = !m[1];
  // a bare name before an @ is an email address, not a site
  if (bare && (FILE_NAME.test(m[2]) || /^[^/?#]*@/.test(m[0]))) return null;
  const rep = inspectLink(unwrap(href), text);
  if (!rep.host || rep.scheme === 'mailto') return null;
  const claimed = m[2].toLowerCase().replace(/^www\./, '');
  const co = orgDomain(claimed);
  if (sameOwner(co, orgDomain(rep.host))) return null;
  const strong = co === fromOrg && !brands.has(co) ? false : !!m[1] || known.has(co);
  return { claimed, host: rep.host, strong };
}

// ───────────────────────────────────────────────────────────── the report

export function assessTrust(input: TrustInput): TrustReport {
  const findings: Finding[] = [];
  const add = (kind: FindingKind, strong: boolean, vars: Record<string, string>) => {
    findings.push({ kind, strong, vars: Object.fromEntries(Object.entries(vars).map(([k, v]) => [k, plain(v)])) });
  };
  const head = (n: string) => input.headers.find(([k]) => k.toLowerCase() === n)?.[1].slice(0, 1000);
  const listId = head('list-id');
  const addr = input.from?.addr ?? '';
  // NFKC and no invisible format characters: Pay\u200bPal and ＰａｙＰａｌ read as PayPal
  const name = (input.from?.name ?? '').slice(0, 300).normalize('NFKC').replace(/\p{Cf}/gu, '').slice(0, 300);
  // no real domain is longer; the end is the part that counts
  const fromDomain = domainOf(addr).slice(-255);
  const fromOrg = orgDomain(fromDomain);
  const shownDomain = displayHost(fromDomain);

  const known = new Set<string>();
  for (const d of input.known) { const o = orgDomain(d); if (o) known.add(o); }
  const brandDomains = BRAND_DOMAINS;

  // 1. authentication, as reported
  const auth = fromDomain ? authReport(input.headers, fromDomain, input.receivers) : null;
  // a list changes the message and so breaks the author's signature: where the
  // author's domain asks for no action, that is how lists work, not a warning
  if (auth?.dmarc?.result === 'fail' && auth.lenient && listId !== undefined) add('dmarc-list', false, { domain: shownDomain });
  else if (auth?.dmarc?.result === 'fail') add('dmarc', true, { domain: shownDomain, by: auth.by });

  // 2. the display name
  if (name && fromOrg) {
    const a = NAME_ADDR.exec(name);
    const d = a ? null : NAME_DOMAIN.exec(name);
    const brand = brandIn(name);
    const said = orgDomain((a ?? d)?.[1] ?? '');
    // "ana@studio.example via Garden list" from the list's own domain is how
    // lists pass mail on. Not for a brand or a domain the viewer writes to.
    const listOrg = orgDomain(/<([^<>\s]+)>/.exec(listId ?? '')?.[1] ?? '');
    const via = listOrg === fromOrg && /\svia\s/i.test(name) && !brandDomains.has(said) && !known.has(said);
    // Exchange's own bounces, from the organisation's own domain
    const bounce = known.has(fromOrg) && /^microsoftexchange[0-9a-f]{32}@/i.test(addr);
    if (said && !sameOwner(said, fromOrg) && via) add('name-via', false, { shown: (a ? a[0] : d![1]).replace(/^['\u2018]/, ''), domain: shownDomain });
    else if (a && !sameOwner(said, fromOrg)) add('name-address', true, { shown: a[0], domain: shownDomain });
    else if (d && !sameOwner(said, fromOrg)) add('name-domain', true, { shown: d[1], domain: shownDomain });
    else if (brand && !bounce && !brand.domains.includes(fromOrg) && !brand.domains.includes(fromDomain)) add('name-brand', true, { brand: brand.name, domain: shownDomain });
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
        if (k !== fromOrg && skeleton(displayHost(k)) === sk) { like = displayHost(k); break; }
      }
    }
    if (like) add('lookalike', true, { domain: shownDomain, like });
    else if (!mixed && shownDomain !== fromDomain) add('idn', false, { domain: shownDomain });
  }

  // 4. replies elsewhere, from someone new
  if (input.firstTime && fromOrg) {
    const other = input.replyTo.find((r) => { const o = orgDomain(domainOf(r.addr)); return o && !sameOwner(o, fromOrg); });
    if (other) add('replyto', false, { shown: other.addr, domain: shownDomain });
  }

  // 5. links that name one site and open another
  const allKnown = new Set([...known, ...brandDomains]);
  const links: LinkFlag[] = [];
  input.links.forEach((l, index) => {
    const f = linkFlag(l.href, l.text, allKnown, fromOrg);
    if (f) links.push({ index, ...f });
  });
  // Bulk mail sends every link through one click counter, other people's sites
  // included. Three links on the same host, in mail that says it is bulk, is a
  // counter: quiet, unless the text names a brand or a domain the viewer uses.
  if (links.some((l) => l.strong) && (listId !== undefined || head('list-unsubscribe') !== undefined)) {
    const uses = new Map<string, number>();
    for (const l of input.links) {
      const rep = inspectLink(unwrap(l.href), '');
      if (rep.scheme !== 'mailto' && rep.host) uses.set(rep.host, (uses.get(rep.host) ?? 0) + 1);
    }
    for (const l of links) {
      const o = orgDomain(l.claimed);
      if (l.strong && (uses.get(l.host) ?? 0) >= 3 && (SOCIAL.has(o) || !allKnown.has(o))) l.strong = false;
    }
  }
  const strongLink = links.find((l) => l.strong);
  if (strongLink) add('link', true, { shown: strongLink.claimed, host: displayHost(strongLink.host) });
  else if (links.length) add('link-quiet', false, { shown: links[0].claimed, host: displayHost(links[0].host) });

  return { auth, findings, strong: findings.some((f) => f.strong), links };
}
