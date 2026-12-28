// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The JMAP protocol layer (RFC 8620 core, RFC 8621 mail and submission).
//
// Pure protocol: no DOM, no storage, no timers. `fetch` is INJECTED and never
// read from the global, so a rig drives it against a mock and a later layer
// can put token refresh in front of it.
//
// THE SERVER IS NOT TRUSTED. Every response is read as untrusted input: a
// broken or hostile server produces a JmapError and never another exception
// type. Ids are opaque strings with a length cap, and the three names that
// could reach a prototype (`__proto__`, `constructor`, `prototype`) are
// refused as ids, so an id is always safe as an object key.
//
// THE TOKEN goes in the Authorization header and nowhere else: never in a
// URL, never in an error's message or detail (server text is scrubbed of it).
//
// WHERE THE TOKEN MAY BE SENT (the endpoint rule). The session document names
// three URLs (apiUrl, downloadUrl, uploadUrl) and each later request carries
// the token to one of them. Each must be:
//   - https, with no user:password part. Plain http is accepted only when the
//     session URL itself is plain http on this machine (127.0.0.1, localhost,
//     [::1]), which is what a local test server is;
//   - on the SAME ORIGIN as the session URL (scheme, host and port), or on a
//     host the caller listed in `allowHosts` (exact name, https, default port).
// There is no "sibling subdomain" guess: telling a provider's own second
// domain from somebody else's needs the public suffix list, which this file
// does not carry, and a wrong guess sends a mailbox token to a stranger. A
// refusal carries the refused host in `detail` (type 'endpointHost'), so a
// caller can ask the person and retry with that host allowed.
//
// REDIRECTS are never followed with the token to another origin. Requests go
// out with `redirect: 'manual'`. Where the runtime shows the Location header,
// a redirect of the SESSION request to the same origin is followed (the
// /.well-known/jmap discovery path), at most three hops; every other redirect
// is refused (type 'redirect'). A browser hides Location from a page, so
// there every redirect is refused and the person gives the final session URL.
//
// A message's Summary here is built from what the server says about the
// message, without downloading its source. It is a listing aid; the source
// (`source()`) stays the truth.

import type { FolderRole, MessageFlags } from './model.ts';
import type { Summary } from './mime.ts';
import { parseMessage, bytesToBinary, binaryToBytes } from './mime.ts';

// ───────────────────────────────────────────────────────────────── types

export interface JmapSession {
  apiUrl: string;
  downloadUrl: string;
  uploadUrl: string;
  accountId: string;
  username: string;
  capabilities: Record<string, unknown>;
  canSubmit: boolean;
  maxObjectsInGet: number;
  maxObjectsInSet: number;
  maxCallsInRequest: number;
  /** seconds; 0 when FUTURERELEASE is not offered */
  delayedSendMax: number;
}

export type JmapErrorKind = 'network' | 'auth' | 'http' | 'protocol' | 'method' | 'state';

/** One fixed sentence per kind: a caller may show `message`, so no server
 *  text ever reaches it. What the server said is in `detail`. */
const MESSAGE: Record<JmapErrorKind, string> = {
  network: 'The mail server could not be reached.',
  auth: 'The mail server refused the sign-in.',
  http: 'The mail server answered with an error.',
  protocol: 'The mail server sent an answer that could not be used.',
  method: 'The mail server could not carry out the request.',
  state: 'The mail server can no longer list what changed; a full sync is needed.',
};

export class JmapError extends Error {
  kind: JmapErrorKind;
  status?: number;
  type?: string;
  detail?: string;
  constructor(kind: JmapErrorKind, more: { status?: number; type?: string; detail?: string } = {}) {
    super(MESSAGE[kind]);
    this.name = 'JmapError';
    this.kind = kind;
    if (more.status !== undefined) this.status = more.status;
    if (more.type !== undefined) this.type = more.type;
    if (more.detail !== undefined) this.detail = more.detail;
  }
}

export interface JmapOptions {
  sessionUrl: string;
  token: string;
  fetch: typeof fetch;
  signal?: AbortSignal;
  /** Extra hosts the token may be sent to (exact names, https, default port). */
  allowHosts?: string[];
  /** The largest blob `source()` returns, in bytes. Default 50 MB. */
  maxBlobBytes?: number;
}

export interface RemoteMailbox {
  id: string; name: string; role: FolderRole | ''; parentId: string | null
  total: number; unread: number; sort: number
}

export interface RemoteMessage {
  id: string; blobId: string; threadId: string; mailboxIds: string[]
  flags: MessageFlags; sum: Summary; size: number; receivedAt: number
}

/** A message the server holds for later (an EmailSubmission whose undoStatus
 *  is 'pending', RFC 8621 §7), with what the list shows of its Email. */
export interface ScheduledSend {
  /** the EmailSubmission's id */
  id: string;
  emailId: string;
  /** when the server releases it (ms); the submission's `sendAt` */
  sendAt: number;
  subject: string;
  to: string[];
  preview: string;
}

export interface Changes<T> { state: string; created: T[]; updated: T[]; destroyed: string[]; more: boolean }

// ───────────────────────────────────────────────────────────── constants

const CORE = 'urn:ietf:params:jmap:core';
const MAIL = 'urn:ietf:params:jmap:mail';
const SUBMISSION = 'urn:ietf:params:jmap:submission';
const ERROR_PREFIX = 'urn:ietf:params:jmap:error:';

const MAX_ID = 255;
const MAX_STATE = 1024;
const MAX_URL = 2048;
const MAX_JSON_BYTES = 32 * 1024 * 1024;
const MAX_PROBLEM_BYTES = 64 * 1024;
const DEFAULT_MAX_BLOB = 50 * 1024 * 1024;
/** Whatever the server allows, one request of ours asks for at most this many. */
const MAX_BATCH = 500;
const MAX_REDIRECTS = 3;
/** messageChanges / mailboxChanges stop after this many rounds and say `more`. */
const MAX_CHANGE_ROUNDS = 20;
const MAX_BODY_PARTS = 2000;
const SNIPPET = 140;
const DEFAULT_PAGE = 50;

const FORBIDDEN = new Set(['__proto__', 'constructor', 'prototype']);
const ROLES: ReadonlySet<string> = new Set(['inbox', 'archive', 'sent', 'drafts', 'trash', 'spam']);
const KEYWORD: Array<[keyof MessageFlags, string]> = [
  ['seen', '$seen'], ['star', '$flagged'], ['answered', '$answered'], ['draft', '$draft'],
];
const EMAIL_PROPS = [
  'id', 'blobId', 'threadId', 'mailboxIds', 'keywords', 'size', 'receivedAt',
  'messageId', 'inReplyTo', 'references', 'from', 'to', 'subject', 'sentAt',
  'hasAttachment', 'preview', 'bodyStructure',
];
/** `subParts` is asked for by name: it is not among the default body
 *  properties, and without it a multipart shows no children. */
const BODY_PROPS = ['type', 'subParts'];
const MAILBOX_PROPS = ['id', 'name', 'parentId', 'role', 'sortOrder', 'totalEmails', 'unreadEmails'];

// ─────────────────────────────────────────────── reading untrusted values

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
/** An OWN property only: a key the server did not send is undefined, whatever
 *  Object.prototype holds. */
const own = (o: Obj, k: string): unknown => (Object.prototype.hasOwnProperty.call(o, k) ? o[k] : undefined);
const bad = (type: string, detail?: string): JmapError => new JmapError('protocol', detail === undefined ? { type } : { type, detail });
const refuse = (type: string): JmapError => new JmapError('method', { type });

const isId = (v: unknown): v is string =>
  typeof v === 'string' && v.length > 0 && v.length <= MAX_ID && !FORBIDDEN.has(v) && !/[\u0000- \u007f]/.test(v);

function serverId(v: unknown): string {
  if (!isId(v)) throw bad('badId');
  return v;
}
/** An id the CALLER passed in: the same rule, reported as the caller's mistake. */
function callerId(v: unknown): string {
  if (!isId(v)) throw refuse('invalidArguments');
  return v;
}
function serverIds(v: unknown): string[] {
  if (v === null || v === undefined) return [];
  if (!Array.isArray(v) || v.length > 100000) throw bad('badIdList');
  return v.map(serverId);
}
function serverState(v: unknown): string {
  if (typeof v !== 'string' || v.length === 0 || v.length > MAX_STATE) throw bad('badState');
  return v;
}
const text = (v: unknown, max: number): string => (typeof v === 'string' ? (v.length > max ? v.slice(0, max) : v) : '');
const tidy = (s: string): string => s.replace(/\s+/g, ' ').trim();
const count = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0);
const when = (v: unknown): number => {
  if (typeof v !== 'string' || v.length > 64) return 0;
  const t = Date.parse(v);
  return Number.isFinite(t) ? t : 0;
};
/** A short machine word (an error type): anything else becomes 'unknown'. */
const word = (v: unknown): string => (typeof v === 'string' && /^[A-Za-z0-9_.:-]{1,64}$/.test(v) ? v : 'unknown');

function clip(s: string, max: number): string {
  const t = tidy(s);
  if (t.length <= max) return t;
  let e = max;
  const c = t.charCodeAt(e - 1);
  if (c >= 0xd800 && c <= 0xdbff) e--;
  return t.slice(0, e).trim();
}

/** A copy of parsed JSON without the forbidden keys, to a fixed depth. */
function cleanCopy(v: unknown, depth: number): unknown {
  if (Array.isArray(v)) return depth <= 0 ? [] : v.slice(0, 1000).map((x) => cleanCopy(x, depth - 1));
  if (!isObj(v)) return typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' ? v : null;
  const out: Obj = {};
  if (depth <= 0) return out;
  for (const k of Object.keys(v).slice(0, 1000)) {
    if (!FORBIDDEN.has(k)) out[k] = cleanCopy(v[k], depth - 1);
  }
  return out;
}

/** One reference token of a JSON pointer (RFC 6901). */
const pointerToken = (s: string): string => s.replace(/~/g, '~0').replace(/\//g, '~1');

function chunks<T>(list: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

// ───────────────────────────────────────────────────────── the endpoint rule

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]']);

interface Rule { base: URL; allow: Set<string> }

function parseUrl(s: string): URL | null {
  if (typeof s !== 'string' || s.length === 0 || s.length > MAX_URL) return null;
  try { return new URL(s); } catch { return null; }
}

/** The session URL the person gave: https, or http on this machine. */
function sessionBase(sessionUrl: string): URL {
  const u = parseUrl(sessionUrl);
  if (!u || u.username || u.password) throw bad('badSessionUrl');
  if (u.protocol === 'https:') return u;
  if (u.protocol === 'http:' && LOOPBACK.has(u.hostname)) return u;
  throw bad('insecureUrl');
}

function makeRule(o: JmapOptions): Rule {
  const allow = new Set<string>();
  if (Array.isArray(o.allowHosts)) {
    for (const h of o.allowHosts) if (typeof h === 'string' && h) allow.add(h.toLowerCase());
  }
  return { base: sessionBase(o.sessionUrl), allow };
}

/** Throws unless the token may be sent to `u` (see the head of this file). */
function checkEndpoint(u: URL, rule: Rule): void {
  if (u.username || u.password) throw bad('endpointUrl');
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && rule.base.protocol === 'http:' && LOOPBACK.has(u.hostname))) {
    throw bad('insecureUrl', u.hostname);
  }
  if (u.origin === rule.base.origin) return;
  if (u.protocol === 'https:' && u.port === '' && rule.allow.has(u.hostname)) return;
  throw bad('endpointHost', u.hostname);
}

/**
 * One of the session's URLs, checked. The string is kept AS WRITTEN (it is a
 * template: `{accountId}` and friends would be percent-encoded by a URL
 * round-trip); a path-only URL is anchored to the session's origin.
 */
function endpoint(raw: unknown, rule: Rule, needs: string): string {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > MAX_URL) throw bad('badSession');
  const abs = raw[0] === '/' && raw[1] !== '/' ? rule.base.origin + raw : raw;
  const u = parseUrl(abs);
  if (!u) throw bad('badSession');
  checkEndpoint(u, rule);
  if (needs && !abs.includes(needs)) throw bad('badSession');
  return abs;
}

/** RFC 6570 level 1, the only level JMAP uses: `{name}` → the encoded value. */
function expand(template: string, vars: Record<string, string>): string {
  return template.replace(/\{([A-Za-z]+)\}/g, (all, name: string) =>
    (Object.prototype.hasOwnProperty.call(vars, name) ? encodeURIComponent(vars[name]) : all));
}

// ─────────────────────────────────────────────────────────────────── http

interface Ctx { fetch: typeof fetch; token: string; signal?: AbortSignal; rule: Rule; maxBlob: number }

function makeCtx(o: JmapOptions): Ctx {
  if (!isObj(o as unknown) || typeof o.fetch !== 'function') throw refuse('invalidArguments');
  // Printable ASCII only: anything else cannot be a header value, and a line
  // break would be a second header.
  if (typeof o.token !== 'string' || !/^[!-~]{1,8192}$/.test(o.token)) throw new JmapError('auth', { type: 'badToken' });
  const maxBlob = typeof o.maxBlobBytes === 'number' && o.maxBlobBytes > 0 ? Math.floor(o.maxBlobBytes) : DEFAULT_MAX_BLOB;
  const ctx: Ctx = { fetch: o.fetch, token: o.token, rule: makeRule(o), maxBlob };
  if (o.signal) ctx.signal = o.signal;
  return ctx;
}

const networkError = (c: Ctx): JmapError => new JmapError('network', c.signal?.aborted ? { type: 'aborted' } : {});

/** Server text for `detail`: one line, capped, and never the token. */
function scrub(c: Ctx, v: unknown): string | undefined {
  if (typeof v !== 'string' || !v) return undefined;
  return v.slice(0, 2000).split(c.token).join('[token]').replace(/[\u0000-\u001f\u007f]+/g, ' ').slice(0, 300);
}

async function drop(res: Response): Promise<void> {
  try { await res.body?.cancel(); } catch { /* already closed */ }
}

async function readCapped(c: Ctx, res: Response, cap: number): Promise<Uint8Array> {
  const declared = Number(res.headers.get('content-length') ?? '');
  if (Number.isFinite(declared) && declared > cap) { await drop(res); throw bad('tooLarge'); }
  try {
    const body = res.body;
    if (!body) {
      const all = new Uint8Array(await res.arrayBuffer());
      if (all.length > cap) throw bad('tooLarge');
      return all;
    }
    const reader = body.getReader();
    const parts: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const r = await reader.read();
      if (r.done) break;
      total += r.value.length;
      if (total > cap) {
        try { await reader.cancel(); } catch { /* closing */ }
        throw bad('tooLarge');
      }
      parts.push(r.value);
    }
    const out = new Uint8Array(total);
    let at = 0;
    for (const p of parts) { out.set(p, at); at += p.length; }
    return out;
  } catch (e) {
    if (e instanceof JmapError) throw e;
    throw networkError(c);
  }
}

async function readJson(c: Ctx, res: Response, cap: number): Promise<unknown> {
  const bytes = await readCapped(c, res, cap);
  try {
    return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
  } catch {
    throw bad('notJson');
  }
}

interface Req { method: 'GET' | 'POST'; body?: string | Uint8Array; type?: string; accept: string; follow?: boolean }

/** One authorised request. Returns only a 2xx response. */
async function request(c: Ctx, url: string, req: Req): Promise<Response> {
  let target = parseUrl(url);
  if (!target) throw bad('endpointUrl');
  const f = c.fetch;            // called bare: a browser's fetch rejects a foreign `this`
  for (let hop = 0; ; hop++) {
    checkEndpoint(target, c.rule);
    const headers: Record<string, string> = { Authorization: `Bearer ${c.token}`, Accept: req.accept };
    if (req.type) headers['Content-Type'] = req.type;
    const init: RequestInit = {
      method: req.method, headers, redirect: 'manual', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer',
    };
    if (req.body !== undefined) init.body = req.body;
    if (c.signal) init.signal = c.signal;
    let res: Response;
    try {
      res = await f(target.href, init);
    } catch {
      throw networkError(c);
    }
    const status = res.status;
    if (res.type === 'opaqueredirect' || (status >= 300 && status < 400)) {
      const loc = res.type === 'opaqueredirect' ? null : res.headers.get('location');
      await drop(res);
      if (!req.follow || req.method !== 'GET' || !loc || hop >= MAX_REDIRECTS) throw bad('redirect');
      let next: URL;
      try { next = new URL(loc, target); } catch { throw bad('redirect'); }
      if (next.origin !== target.origin || next.username || next.password) throw bad('redirect', next.hostname);
      target = next;
      continue;
    }
    if (status === 401 || status === 403) { await drop(res); throw new JmapError('auth', { status }); }
    if (status < 200 || status >= 300) {
      // RFC 7807 problem details, when the server sent them.
      let type: string | undefined, detail: string | undefined;
      try {
        const p = await readJson(c, res, MAX_PROBLEM_BYTES);
        if (isObj(p)) {
          const t = own(p, 'type');
          if (typeof t === 'string') type = word(t.startsWith(ERROR_PREFIX) ? t.slice(ERROR_PREFIX.length) : t);
          detail = scrub(c, own(p, 'detail'));
        }
      } catch (e) {
        if (e instanceof JmapError && e.kind === 'network') throw e;
      }
      const more: { status: number; type?: string; detail?: string } = { status };
      if (type !== undefined) more.type = type;
      if (detail !== undefined) more.detail = detail;
      throw new JmapError('http', more);
    }
    return res;
  }
}

/** Nothing but a JmapError leaves a public entry point. */
async function guarded<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (e) {
    if (e instanceof JmapError) throw e;
    throw bad('unexpected');
  }
}

// ──────────────────────────────────────────────────────────────── session

function limit(core: Obj, key: string): number {
  const v = own(core, key);
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 1) throw bad('badSession');
  return Math.floor(v);
}

function readSession(v: unknown, rule: Rule): JmapSession {
  if (!isObj(v)) throw bad('badSession');
  const caps = own(v, 'capabilities');
  if (!isObj(caps)) throw bad('badSession');
  const core = own(caps, CORE);
  if (!isObj(core)) throw bad('badSession');
  if (own(caps, MAIL) === undefined) throw bad('noMail');
  const primary = own(v, 'primaryAccounts');
  const accounts = own(v, 'accounts');
  if (!isObj(primary) || !isObj(accounts)) throw bad('badSession');
  const rawAccount = own(primary, MAIL);
  if (rawAccount === undefined || rawAccount === null) throw bad('noMail');
  const accountId = serverId(rawAccount);
  const account = own(accounts, accountId);
  if (!isObj(account)) throw bad('badSession');
  const accountCaps = own(account, 'accountCapabilities');
  if (!isObj(accountCaps) || own(accountCaps, MAIL) === undefined) throw bad('noMail');
  const sub = own(accountCaps, SUBMISSION);
  const canSubmit = own(caps, SUBMISSION) !== undefined && isObj(sub) && own(account, 'isReadOnly') !== true;
  const maxCallsInRequest = limit(core, 'maxCallsInRequest');
  if (maxCallsInRequest < 3) throw bad('badSession');     // a changes round is three calls
  return {
    apiUrl: endpoint(own(v, 'apiUrl'), rule, ''),
    downloadUrl: endpoint(own(v, 'downloadUrl'), rule, '{blobId}'),
    uploadUrl: endpoint(own(v, 'uploadUrl'), rule, ''),
    accountId,
    username: text(own(v, 'username'), 320),
    capabilities: cleanCopy(caps, 6) as Record<string, unknown>,
    canSubmit,
    maxObjectsInGet: Math.min(limit(core, 'maxObjectsInGet'), MAX_BATCH),
    maxObjectsInSet: Math.min(limit(core, 'maxObjectsInSet'), MAX_BATCH),
    maxCallsInRequest: Math.min(maxCallsInRequest, 1000),
    delayedSendMax: canSubmit && isObj(sub) ? count(own(sub, 'maxDelayedSend')) : 0,
  };
}

export async function openSession(o: JmapOptions): Promise<JmapSession> {
  return guarded(async () => {
    const c = makeCtx(o);
    const res = await request(c, c.rule.base.href, { method: 'GET', accept: 'application/json', follow: true });
    return readSession(await readJson(c, res, MAX_JSON_BYTES), c.rule);
  });
}

// ─────────────────────────────────────────────────── server objects → ours

function readMailbox(v: unknown): RemoteMailbox {
  if (!isObj(v)) throw bad('badMailbox');
  const rawRole = text(own(v, 'role'), 64).toLowerCase();
  const role = rawRole === 'junk' ? 'spam' : rawRole;
  const parent = own(v, 'parentId');
  return {
    id: serverId(own(v, 'id')),
    name: tidy(text(own(v, 'name'), 500)),
    role: ROLES.has(role) ? (role as FolderRole) : '',
    parentId: parent === null || parent === undefined ? null : serverId(parent),
    total: count(own(v, 'totalEmails')),
    unread: count(own(v, 'unreadEmails')),
    sort: count(own(v, 'sortOrder')),
  };
}

function readAddresses(v: unknown): Array<{ name: string; email: string }> {
  if (!Array.isArray(v)) return [];
  const out: Array<{ name: string; email: string }> = [];
  for (const a of v.slice(0, 500)) {
    if (!isObj(a)) continue;
    const email = text(own(a, 'email'), 320).trim().toLowerCase();
    if (email) out.push({ name: tidy(text(own(a, 'name'), 500)), email });
  }
  return out;
}

function readMessageIds(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const s of v.slice(0, 500)) {
    const id = text(s, 998).trim().replace(/^<|>$/g, '');
    if (id) out.push(id);
  }
  return out;
}

/** True when any part of the body tree is text/calendar. No recursion: a
 *  stack, and a cap on how many parts are looked at. */
function hasCalendar(v: unknown): boolean {
  const stack: unknown[] = [v];
  let seen = 0;
  while (stack.length && seen < MAX_BODY_PARTS) {
    const p = stack.pop();
    seen++;
    if (!isObj(p)) continue;
    if (text(own(p, 'type'), 100).trim().toLowerCase() === 'text/calendar') return true;
    const kids = own(p, 'subParts');
    if (Array.isArray(kids)) for (const k of kids.slice(0, MAX_BODY_PARTS)) stack.push(k);
  }
  return false;
}

function readEmail(v: unknown): RemoteMessage {
  if (!isObj(v)) throw bad('badEmail');
  const mailboxIds: string[] = [];
  const boxes = own(v, 'mailboxIds');
  if (isObj(boxes)) {
    for (const k of Object.keys(boxes)) if (boxes[k] === true) mailboxIds.push(serverId(k));
  }
  const flags: MessageFlags = {};
  const keywords = own(v, 'keywords');
  if (isObj(keywords)) {
    const have = new Set<string>();
    for (const k of Object.keys(keywords)) if (keywords[k] === true) have.add(k.toLowerCase());
    for (const [flag, keyword] of KEYWORD) if (have.has(keyword)) flags[flag] = true;
  }
  const from = readAddresses(own(v, 'from'));
  const receivedAt = when(own(v, 'receivedAt'));
  const refs: string[] = [];
  const seen = new Set<string>();
  for (const id of [...readMessageIds(own(v, 'references')), ...readMessageIds(own(v, 'inReplyTo'))]) {
    if (!seen.has(id)) { seen.add(id); refs.push(id); }
  }
  const msgids = readMessageIds(own(v, 'messageId'));
  return {
    id: serverId(own(v, 'id')),
    blobId: serverId(own(v, 'blobId')),
    threadId: serverId(own(v, 'threadId')),
    mailboxIds,
    flags,
    sum: {
      from: from.length ? from[0].email : '',
      fromName: from.length ? from[0].name : '',
      to: readAddresses(own(v, 'to')).map((a) => a.email),
      subject: tidy(text(own(v, 'subject'), 2000)),
      date: when(own(v, 'sentAt')) || receivedAt,
      snippet: clip(text(own(v, 'preview'), 1024), SNIPPET),
      msgid: msgids.length ? msgids[0] : '',
      refs,
      att: own(v, 'hasAttachment') === true ? 1 : 0,
      cal: hasCalendar(own(v, 'bodyStructure')),
    },
    size: count(own(v, 'size')),
    receivedAt,
  };
}

function readList<T>(args: Obj, read: (v: unknown) => T): T[] {
  const list = own(args, 'list');
  if (!Array.isArray(list) || list.length > 100000) throw bad('badList');
  return list.map(read);
}

// ───────────────────────────────────────────────────────────────── client

type Call = [name: string, args: Obj, callId: string];

export class JmapClient {
  private session: JmapSession;
  private ctx: Ctx;

  /** `session` is checked again here: it may have come back from storage, and
   *  its URLs decide where the token goes. Throws a JmapError. */
  constructor(session: JmapSession, o: JmapOptions) {
    const ctx = makeCtx(o);
    if (!isObj(session as unknown)) throw refuse('invalidArguments');
    const n = (v: unknown, lo: number): number => Math.max(lo, Math.min(MAX_BATCH, count(v)));
    this.session = {
      apiUrl: endpoint(session.apiUrl, ctx.rule, ''),
      downloadUrl: endpoint(session.downloadUrl, ctx.rule, '{blobId}'),
      uploadUrl: endpoint(session.uploadUrl, ctx.rule, ''),
      accountId: callerId(session.accountId),
      username: text(session.username, 320),
      capabilities: isObj(session.capabilities) ? session.capabilities : {},
      canSubmit: session.canSubmit === true,
      maxObjectsInGet: n(session.maxObjectsInGet, 1),
      maxObjectsInSet: n(session.maxObjectsInSet, 1),
      maxCallsInRequest: n(session.maxCallsInRequest, 3),
      delayedSendMax: count(session.delayedSendMax),
    };
    this.ctx = ctx;
  }

  // ── one API request: the calls, in order; returns each call's arguments

  private async call(calls: Call[], using: string[] = [CORE, MAIL]): Promise<Obj[]> {
    const res = await request(this.ctx, this.session.apiUrl, {
      method: 'POST', type: 'application/json', accept: 'application/json',
      body: JSON.stringify({ using, methodCalls: calls }),
    });
    const body = await readJson(this.ctx, res, MAX_JSON_BYTES);
    if (!isObj(body)) throw bad('badResponse');
    const responses = own(body, 'methodResponses');
    if (!Array.isArray(responses)) throw bad('badResponse');
    const byCall = new Map<string, Array<[string, Obj]>>();
    for (const r of responses.slice(0, 1000)) {
      if (!Array.isArray(r) || r.length !== 3 || typeof r[0] !== 'string' || !isObj(r[1]) || typeof r[2] !== 'string') throw bad('badResponse');
      const list = byCall.get(r[2]);
      if (list) list.push([r[0], r[1]]); else byCall.set(r[2], [[r[0], r[1]]]);
    }
    const out: Obj[] = [];
    for (const [name, , callId] of calls) {
      const got = byCall.get(callId);
      if (!got) throw bad('missingResponse');
      const [gotName, args] = got[0];
      if (gotName === 'error') {
        const type = word(own(args, 'type'));
        const detail = scrub(this.ctx, own(args, 'description'));
        throw new JmapError(type === 'cannotCalculateChanges' ? 'state' : 'method', detail === undefined ? { type } : { type, detail });
      }
      if (gotName !== name) throw bad('wrongMethod');
      out.push(args);
    }
    return out;
  }

  private pageLimit(v: number | undefined): number {
    const n = v === undefined ? DEFAULT_PAGE : count(v);
    return Math.max(1, Math.min(n || 1, this.session.maxObjectsInGet));
  }

  private queryArgs(o: { mailboxId?: string; text?: string; position?: number; limit?: number }): Obj {
    const filter: Obj = {};
    if (o.mailboxId !== undefined) filter.inMailbox = callerId(o.mailboxId);
    if (o.text !== undefined && o.text !== '') filter.text = text(o.text, 1000);
    const args: Obj = {
      accountId: this.session.accountId,
      sort: [{ property: 'receivedAt', isAscending: false }],
      position: count(o.position),
      limit: this.pageLimit(o.limit),
      calculateTotal: true,
    };
    if (Object.keys(filter).length) args.filter = filter;
    return args;
  }

  private emailGet(ids: Obj): Obj {
    return { accountId: this.session.accountId, ...ids, properties: EMAIL_PROPS, bodyProperties: BODY_PROPS };
  }

  // ── mailboxes

  mailboxes(): Promise<{ state: string; list: RemoteMailbox[] }> {
    return guarded(async () => {
      const [r] = await this.call([['Mailbox/get', { accountId: this.session.accountId, ids: null, properties: MAILBOX_PROPS }, 'm']]);
      return { state: serverState(own(r, 'state')), list: readList(r, readMailbox) };
    });
  }

  mailboxChanges(since: string): Promise<Changes<RemoteMailbox>> {
    return guarded(() => this.changes('Mailbox', since, { properties: MAILBOX_PROPS }, readMailbox));
  }

  // ── messages

  /** newest first, one page; `position` continues */
  query(o: { mailboxId?: string; text?: string; position?: number; limit?: number }): Promise<{ ids: string[]; total: number; queryState: string }> {
    return guarded(async () => {
      const [r] = await this.call([['Email/query', this.queryArgs(o), 'q']]);
      return { ids: serverIds(own(r, 'ids')), total: count(own(r, 'total')), queryState: serverState(own(r, 'queryState')) };
    });
  }

  /** In batches of the server's maxObjectsInGet, one request after another.
   *  `state` is the FIRST batch's: syncing on from the oldest state can only
   *  repeat a change, never miss one. */
  messages(ids: string[]): Promise<{ state: string; list: RemoteMessage[]; notFound: string[] }> {
    return guarded(async () => {
      if (!Array.isArray(ids)) throw refuse('invalidArguments');
      const want = [...new Set(ids.map(callerId))];
      const list: RemoteMessage[] = [];
      const notFound: string[] = [];
      let state = '';
      const parts = chunks(want, this.session.maxObjectsInGet);
      if (!parts.length) parts.push([]);
      for (const part of parts) {
        const [r] = await this.call([['Email/get', this.emailGet({ ids: part }), 'g']]);
        if (!state) state = serverState(own(r, 'state'));
        const asked = new Set(part);
        for (const m of readList(r, readEmail)) if (asked.has(m.id)) list.push(m);
        for (const id of serverIds(own(r, 'notFound'))) if (asked.has(id)) notFound.push(id);
      }
      return { state, list, notFound };
    });
  }

  /** One mailbox page, newest first: Email/query and Email/get in ONE request. */
  page(o: { mailboxId: string; position?: number; limit?: number }): Promise<{ state: string; list: RemoteMessage[]; total: number }> {
    return guarded(async () => {
      const [q, g] = await this.call([
        ['Email/query', this.queryArgs({ mailboxId: callerId(o.mailboxId), position: o.position, limit: o.limit }), 'q'],
        ['Email/get', this.emailGet({ '#ids': { resultOf: 'q', name: 'Email/query', path: '/ids' } }), 'g'],
      ]);
      const byId = new Map<string, RemoteMessage>();
      for (const m of readList(g, readEmail)) byId.set(m.id, m);
      const list: RemoteMessage[] = [];
      for (const id of serverIds(own(q, 'ids'))) {
        const m = byId.get(id);
        if (m) { list.push(m); byId.delete(id); }
      }
      return { state: serverState(own(g, 'state')), list, total: count(own(q, 'total')) };
    });
  }

  /** Everything that changed since `since`. Follows hasMoreChanges for up to
   *  MAX_CHANGE_ROUNDS requests; `more` true means call again with `state`.
   *  Throws kind 'state' when the server can no longer tell (resync in full). */
  messageChanges(since: string): Promise<Changes<RemoteMessage>> {
    return guarded(() => this.changes('Email', since, { properties: EMAIL_PROPS, bodyProperties: BODY_PROPS }, readEmail));
  }

  private async changes<T extends { id: string }>(type: 'Email' | 'Mailbox', since: string, getArgs: Obj, read: (v: unknown) => T): Promise<Changes<T>> {
    if (typeof since !== 'string' || since.length === 0 || since.length > MAX_STATE) throw refuse('invalidArguments');
    const accountId = this.session.accountId;
    const created = new Map<string, T>();
    const updated = new Map<string, T>();
    const destroyed = new Set<string>();
    let state = since;
    let more = true;
    for (let round = 0; more && round < MAX_CHANGE_ROUNDS; round++) {
      const ref = (path: string): Obj => ({ accountId, '#ids': { resultOf: 'c', name: `${type}/changes`, path }, ...getArgs });
      const [ch, gc, gu] = await this.call([
        [`${type}/changes`, { accountId, sinceState: state, maxChanges: this.session.maxObjectsInGet }, 'c'],
        [`${type}/get`, ref('/created'), 'gc'],
        [`${type}/get`, ref('/updated'), 'gu'],
      ]);
      const newState = serverState(own(ch, 'newState'));
      const got = new Map<string, T>();
      for (const m of readList(gc, read)) got.set(m.id, m);
      for (const m of readList(gu, read)) got.set(m.id, m);
      // An id the server lists but no longer returns was destroyed after this
      // page; a later page (or the next sync) says so.
      for (const id of serverIds(own(ch, 'created'))) {
        const m = got.get(id);
        if (!m) continue;
        if (destroyed.delete(id) || updated.has(id)) updated.set(id, m); else created.set(id, m);
      }
      for (const id of serverIds(own(ch, 'updated'))) {
        const m = got.get(id);
        if (!m) continue;
        if (created.has(id)) created.set(id, m); else updated.set(id, m);
      }
      for (const id of serverIds(own(ch, 'destroyed'))) {
        // Created and destroyed inside this one sync: the caller never saw it.
        if (created.delete(id)) continue;
        updated.delete(id);
        destroyed.add(id);
      }
      more = own(ch, 'hasMoreChanges') === true;
      if (more && newState === state) throw bad('stuckState');
      state = newState;
    }
    return { state, created: [...created.values()], updated: [...updated.values()], destroyed: [...destroyed], more };
  }

  /** The RFC 5322 source as a binary string (one char per byte). */
  source(blobId: string): Promise<string> {
    return guarded(async () => {
      const url = expand(this.session.downloadUrl, {
        accountId: this.session.accountId, blobId: callerId(blobId), name: 'message.eml', type: 'message/rfc822',
      });
      const res = await request(this.ctx, url, { method: 'GET', accept: '*/*' });
      return bytesToBinary(await readCapped(this.ctx, res, this.ctx.maxBlob));
    });
  }

  // ── changing messages

  /** `failed` maps an id to the server's SetError type; ids not in it changed. */
  setFlags(ids: string[], flags: Partial<MessageFlags>): Promise<{ state: string; failed: Record<string, string> }> {
    return guarded(async () => {
      const patch: Obj = {};
      for (const [flag, keyword] of KEYWORD) {
        const v = isObj(flags as unknown) ? own(flags as Obj, flag) : undefined;
        if (v === true) patch[`keywords/${keyword}`] = true;
        else if (v === false) patch[`keywords/${keyword}`] = null;
      }
      return this.set(ids, patch);
    });
  }

  /** With `fromMailboxId` the message leaves that mailbox only (it keeps any
   *  others it is in); without, `toMailboxId` becomes its only mailbox. */
  move(ids: string[], toMailboxId: string, fromMailboxId?: string): Promise<{ state: string; failed: Record<string, string> }> {
    return guarded(async () => {
      const to = callerId(toMailboxId);
      if (fromMailboxId === undefined) return this.set(ids, { mailboxIds: { [to]: true } });
      const from = callerId(fromMailboxId);
      const patch: Obj = { [`mailboxIds/${pointerToken(to)}`]: true };
      if (from !== to) patch[`mailboxIds/${pointerToken(from)}`] = null;
      return this.set(ids, patch);
    });
  }

  destroy(ids: string[]): Promise<{ state: string; failed: Record<string, string> }> {
    return guarded(() => this.set(ids, null));
  }

  /** Email/set for `ids`: the same patch for each, or destroy when null. */
  private async set(ids: string[], patch: Obj | null): Promise<{ state: string; failed: Record<string, string> }> {
    if (!Array.isArray(ids)) throw refuse('invalidArguments');
    const want = [...new Set(ids.map(callerId))];
    const failed: Record<string, string> = Object.create(null) as Record<string, string>;
    let state = '';
    const parts = chunks(want, this.session.maxObjectsInSet);
    if (!parts.length) parts.push([]);
    for (const part of parts) {
      const args: Obj = { accountId: this.session.accountId };
      if (patch) args.update = Object.fromEntries(part.map((id) => [id, patch]));
      else args.destroy = part;
      const [r] = await this.call([['Email/set', args, 's']]);
      state = serverState(own(r, 'newState'));
      const done = new Set<string>();
      const okv = own(r, patch ? 'updated' : 'destroyed');
      if (patch) { if (isObj(okv)) for (const k of Object.keys(okv)) done.add(k); }
      else if (Array.isArray(okv)) for (const k of okv) if (typeof k === 'string') done.add(k);
      const not = own(r, patch ? 'notUpdated' : 'notDestroyed');
      for (const id of part) {
        const err = isObj(not) ? own(not, id) : undefined;
        if (err !== undefined) failed[id] = isObj(err) ? word(own(err, 'type')) : 'unknown';
        else if (!done.has(id)) failed[id] = 'noResponse';
      }
    }
    return { state, failed };
  }

  // ── sending

  identities(): Promise<Array<{ id: string; name: string; email: string }>> {
    return guarded(async () => {
      if (!this.session.canSubmit) return [];
      const [r] = await this.call(
        [['Identity/get', { accountId: this.session.accountId, ids: null, properties: ['id', 'name', 'email'] }, 'i']],
        [CORE, MAIL, SUBMISSION],
      );
      return readList(r, (v) => {
        if (!isObj(v)) throw bad('badIdentity');
        return { id: serverId(own(v, 'id')), name: tidy(text(own(v, 'name'), 500)), email: text(own(v, 'email'), 320).trim().toLowerCase() };
      });
    });
  }

  private async upload(raw: string): Promise<string> {
    if (typeof raw !== 'string' || raw.length === 0 || /[^\u0000-ÿ]/.test(raw)) throw refuse('invalidArguments');
    const url = expand(this.session.uploadUrl, { accountId: this.session.accountId });
    const res = await request(this.ctx, url, { method: 'POST', type: 'message/rfc822', accept: 'application/json', body: binaryToBytes(raw) });
    const body = await readJson(this.ctx, res, MAX_PROBLEM_BYTES);
    if (!isObj(body)) throw bad('badUpload');
    return serverId(own(body, 'blobId'));
  }

  /** The id the server gave creation `key`, or the SetError it gave instead. */
  private created(r: Obj, key: string): string {
    const made = own(r, 'created');
    const one = isObj(made) ? own(made, key) : undefined;
    if (isObj(one)) return serverId(own(one, 'id'));
    const not = own(r, 'notCreated');
    const err = isObj(not) ? own(not, key) : undefined;
    if (!isObj(err)) throw bad('badResponse');
    const detail = scrub(this.ctx, own(err, 'description'));
    const type = word(own(err, 'type'));
    throw new JmapError('method', detail === undefined ? { type } : { type, detail });
  }

  private async importBlob(blobId: string, mailboxId: string, keywords: Obj): Promise<string> {
    const [r] = await this.call([['Email/import', {
      accountId: this.session.accountId,
      emails: { e: { blobId, mailboxIds: { [mailboxId]: true }, keywords } },
    }, 'i']]);
    return this.created(r, 'e');
  }

  /**
   * Upload the source, create the Email in Drafts, and submit it; on success
   * the server moves it to Sent and clears $draft. Three requests, in order:
   * the upload, Email/import, EmailSubmission/set. If the submission is
   * refused the imported draft is destroyed again (best effort), so a retry
   * does not leave a second copy; the caller still holds the source. If it is
   * NOT KNOWN whether the server accepted it (no answer, or one that cannot be
   * read), nothing is undone and the error's type is 'maybeSent': never retry
   * that by itself, ask the person.
   *
   * `sendAt` (ms) asks the server to hold the message (FUTURERELEASE,
   * HOLDUNTIL). It throws kind 'method' type 'delayedSendUnsupported' when the
   * session does not offer that, and 'delayedSendTooFar' past its limit; a
   * time already past sends now.
   */
  send(o: { raw: string; identityId: string; draftsId: string; sentId: string; sendAt?: number }): Promise<{ emailId: string; submissionId: string }> {
    return guarded(async () => {
      if (!isObj(o as unknown)) throw refuse('invalidArguments');
      const identityId = callerId(o.identityId);
      const draftsId = callerId(o.draftsId);
      const sentId = callerId(o.sentId);
      if (!this.session.canSubmit) throw refuse('submissionUnsupported');
      let envelope: Obj | undefined;
      if (o.sendAt !== undefined) {
        if (typeof o.sendAt !== 'number' || !Number.isFinite(o.sendAt)) throw refuse('invalidArguments');
        if (this.session.delayedSendMax <= 0) throw refuse('delayedSendUnsupported');
        const wait = o.sendAt - Date.now();
        if (wait > this.session.delayedSendMax * 1000) throw refuse('delayedSendTooFar');
        if (wait > 0) {
          // A hold is an SMTP parameter on the envelope, and an envelope given
          // at all must be given whole: sender and every recipient.
          const p = parseMessage(typeof o.raw === 'string' ? o.raw : '');
          const rcpt = [...new Set([...p.to, ...p.cc, ...p.bcc].map((a) => a.addr).filter(Boolean))];
          if (!p.from.length || !p.from[0].addr || !rcpt.length) throw refuse('invalidArguments');
          envelope = {
            mailFrom: { email: p.from[0].addr, parameters: { HOLDUNTIL: new Date(o.sendAt).toISOString().replace(/\.\d{3}Z$/, 'Z') } },
            rcptTo: rcpt.map((email) => ({ email, parameters: null })),
          };
        }
      }
      const blobId = await this.upload(o.raw);
      const emailId = await this.importBlob(blobId, draftsId, { $draft: true, $seen: true });
      try {
        const submission: Obj = { emailId, identityId };
        if (envelope) submission.envelope = envelope;
        const onSuccess: Obj = { 'keywords/$draft': null };
        if (draftsId !== sentId) {
          onSuccess[`mailboxIds/${pointerToken(draftsId)}`] = null;
          onSuccess[`mailboxIds/${pointerToken(sentId)}`] = true;
        }
        const [r] = await this.call([['EmailSubmission/set', {
          accountId: this.session.accountId,
          create: { s: submission },
          onSuccessUpdateEmail: { '#s': onSuccess },
        }, 's']], [CORE, MAIL, SUBMISSION]);
        return { emailId, submissionId: this.created(r, 's') };
      } catch (e) {
        // Only a definite refusal means it was not sent. A lost, broken or
        // partial answer may follow a submission the server accepted: undoing
        // the copy would erase a sent message, and a retry would send it twice.
        const refused = e instanceof JmapError &&
          ((e.kind === 'method' && e.type !== 'serverPartialFail') || e.kind === 'auth');
        if (!refused) throw new JmapError(e instanceof JmapError ? e.kind : 'protocol', { type: 'maybeSent' });
        try { await this.set([emailId], null); } catch { /* the first error is the one to report */ }
        throw e;
      }
    });
  }

  /**
   * The messages the server holds for later: EmailSubmission/query for
   * undoStatus 'pending', then EmailSubmission/get and the Emails' subject,
   * recipients and preview, all in ONE request (RFC 8621 §7.3; back
   * references). Soonest first. At most `limit` (default 100).
   */
  scheduled(limit = 100): Promise<ScheduledSend[]> {
    return guarded(async () => {
      if (!this.session.canSubmit) return [];
      const accountId = this.session.accountId;
      const n = Math.max(1, Math.min(MAX_BATCH, count(limit) || 1, this.session.maxObjectsInGet));
      const [q, g, e] = await this.call([
        ['EmailSubmission/query', { accountId, filter: { undoStatus: 'pending' }, position: 0, limit: n }, 'q'],
        ['EmailSubmission/get', {
          accountId, '#ids': { resultOf: 'q', name: 'EmailSubmission/query', path: '/ids' },
          properties: ['id', 'emailId', 'sendAt', 'undoStatus'],
        }, 'g'],
        ['Email/get', {
          accountId, '#ids': { resultOf: 'g', name: 'EmailSubmission/get', path: '/list/*/emailId' },
          properties: ['id', 'subject', 'to', 'preview'],
        }, 'e'],
      ], [CORE, MAIL, SUBMISSION]);
      const asked = new Set(serverIds(own(q, 'ids')));
      const mail = new Map<string, Obj>();
      for (const m of readList(e, (v) => { if (!isObj(v)) throw bad('badEmail'); return v; })) mail.set(serverId(own(m, 'id')), m);
      const out: ScheduledSend[] = [];
      for (const s of readList(g, (v) => { if (!isObj(v)) throw bad('badSubmission'); return v; })) {
        const id = serverId(own(s, 'id'));
        // a server that ignores the filter must not make a sent message look held
        if (!asked.has(id) || own(s, 'undoStatus') !== 'pending') continue;
        const emailId = serverId(own(s, 'emailId'));
        const m = mail.get(emailId);
        out.push({
          id, emailId, sendAt: when(own(s, 'sendAt')),
          subject: m ? tidy(text(own(m, 'subject'), 2000)) : '',
          to: m ? readAddresses(own(m, 'to')).map((a) => a.name || a.email) : [],
          preview: m ? clip(text(own(m, 'preview'), 1024), SNIPPET) : '',
        });
      }
      return out.sort((a, b) => a.sendAt - b.sendAt || (a.id < b.id ? -1 : 1));
    });
  }

  /**
   * Cancel a held message (EmailSubmission/set update undoStatus 'canceled',
   * RFC 8621 §7.5) and, in the same call, put its Email back in Drafts as a
   * draft (onSuccessUpdateEmail, applied only if the cancel succeeded).
   * Throws kind 'method' with the server's SetError type (e.g. 'cannotUnsend'
   * when it has already gone).
   */
  cancelScheduled(o: { submissionId: string; draftsId: string; sentId?: string }): Promise<void> {
    return guarded(async () => {
      if (!isObj(o as unknown)) throw refuse('invalidArguments');
      const id = callerId(o.submissionId);
      const draftsId = callerId(o.draftsId);
      if (!this.session.canSubmit) throw refuse('submissionUnsupported');
      const back: Obj = { 'keywords/$draft': true, [`mailboxIds/${pointerToken(draftsId)}`]: true };
      if (o.sentId !== undefined) {
        const sentId = callerId(o.sentId);
        if (sentId !== draftsId) back[`mailboxIds/${pointerToken(sentId)}`] = null;
      }
      const [r] = await this.call([['EmailSubmission/set', {
        accountId: this.session.accountId,
        update: { [id]: { undoStatus: 'canceled' } },
        onSuccessUpdateEmail: { [id]: back },
      }, 's']], [CORE, MAIL, SUBMISSION]);
      const done = own(r, 'updated');
      if (isObj(done) && Object.prototype.hasOwnProperty.call(done, id)) return;
      const not = own(r, 'notUpdated');
      const err = isObj(not) ? own(not, id) : undefined;
      if (!isObj(err)) throw bad('badResponse');
      const detail = scrub(this.ctx, own(err, 'description'));
      const type = word(own(err, 'type'));
      throw new JmapError('method', detail === undefined ? { type } : { type, detail });
    });
  }

  importMessage(o: { raw: string; mailboxId: string; flags?: MessageFlags }): Promise<{ emailId: string }> {
    return guarded(async () => {
      if (!isObj(o as unknown)) throw refuse('invalidArguments');
      const mailboxId = callerId(o.mailboxId);
      const keywords: Obj = {};
      for (const [flag, keyword] of KEYWORD) if (isObj(o.flags as unknown) && own(o.flags as Obj, flag) === true) keywords[keyword] = true;
      const blobId = await this.upload(o.raw);
      return { emailId: await this.importBlob(blobId, mailboxId, keywords) };
    });
  }
}
