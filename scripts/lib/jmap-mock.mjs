// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// A mock JMAP server (RFC 8620 core, RFC 8621 mail and submission) for rigs.
// node:http only, in memory, bound to 127.0.0.1 on a port the OS picks. It
// never talks to anything: no real account, host or credential is involved.
//
//   const mock = await startJmapMock({ futureRelease: 3600 })
//   (`now: () => ms` sets the server's clock for FUTURERELEASE; default Date.now)
//   mock.sessionUrl, mock.wellKnownUrl, mock.token, mock.accountId
//   mock.store        the mailbox: addEmail / updateEmail / destroyEmail / ...
//   mock.requests     every request received, in order (headers and body)
//   mock.fail({...})  queue ONE misbehaviour for the next matching request
//   await mock.close()
//
// What it implements: the session document, Core/echo, Mailbox/get|changes,
// Email/get|changes|query|set (update, destroy)|import, Identity/get,
// EmailSubmission/get|query|set (with onSuccessUpdateEmail and, when
// configured, FUTURERELEASE; an update may only cancel a pending one), blob upload and download, result references, per-call
// method errors, request-level errors (notJSON, notRequest, unknownCapability,
// limit), 401 for a wrong or missing bearer token, and CORS for any origin
// including `null` (a file:// page).
//
// States: one counter per type, and EVERY object change is its own state, so
// /changes can stop at any maxChanges and hand back an intermediate state.
//
// fail(entry): `on` limits it to 'session' | 'api' | 'download' | 'upload'.
//   { delayMs }                      answer late (then normally, or as below)
//   { status, problem?, body? }      an HTTP error; `problem` is the JMAP error type
//   { text }                         this exact body, status 200 (malformed JSON, `__proto__` keys)
//   { json }                         this value as the body
//   { transform(body) }              the real answer, changed by the function
//   { redirect, status? }            a redirect to that URL
//   { methodError: { name, type } }  that method call answers with an error
//   { bytes, declare?, hangUp? }     (download) these bytes; `declare` is a
//                                    Content-Length to claim, false for none;
//                                    `hangUp` drops the connection mid-body

import http from 'node:http';
import { randomBytes } from 'node:crypto';

const CORE = 'urn:ietf:params:jmap:core';
const MAIL = 'urn:ietf:params:jmap:mail';
const SUBMISSION = 'urn:ietf:params:jmap:submission';
const ERR = 'urn:ietf:params:jmap:error:';

class MethodError extends Error {
  constructor(type, more = {}) { super(type); this.type = type; this.more = more; }
}
class SetError extends Error {
  constructor(type, more = {}) { super(type); this.type = type; this.more = more; }
}

const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const isObj = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);

// ─────────────────────────────────────────────── just enough RFC 5322 / MIME

function decodeWords(s) {
  return s.replace(/=\?([^?]+)\?([bBqQ])\?([^?]*)\?=(\s+(?==\?))?/g, (_all, _cs, enc, data) => {
    const buf = enc.toLowerCase() === 'b'
      ? Buffer.from(data, 'base64')
      : Buffer.from(data.replace(/_/g, ' ').replace(/=([0-9A-Fa-f]{2})/g, (_m, h) => String.fromCharCode(parseInt(h, 16))), 'latin1');
    return buf.toString('utf8');
  });
}

function splitHeaders(latin1) {
  let cut = latin1.indexOf('\r\n\r\n');
  let skip = 4;
  const alt = latin1.indexOf('\n\n');
  if (cut < 0 || (alt >= 0 && alt < cut)) { cut = alt; skip = 2; }
  const head = cut < 0 ? latin1 : latin1.slice(0, cut);
  const body = cut < 0 ? '' : latin1.slice(cut + skip);
  const headers = new Map();
  for (const line of head.replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/)) {
    const c = line.indexOf(':');
    if (c <= 0) continue;
    const name = line.slice(0, c).trim().toLowerCase();
    if (!headers.has(name)) headers.set(name, line.slice(c + 1).trim());
  }
  return { headers, body };
}

function addresses(v) {
  if (!v) return null;
  const out = [];
  let cur = '', quoted = false, angle = false;
  const flush = () => {
    const s = cur.trim();
    cur = '';
    if (!s) return;
    const m = /^(.*)<([^>]*)>\s*$/.exec(s);
    if (m) out.push({ name: decodeWords(m[1].trim().replace(/^"(.*)"$/, '$1')) || null, email: m[2].trim() });
    else out.push({ name: null, email: s });
  };
  for (const ch of v) {
    if (ch === '"') quoted = !quoted;
    else if (ch === '<' && !quoted) angle = true;
    else if (ch === '>' && !quoted) angle = false;
    if (ch === ',' && !quoted && !angle) flush(); else cur += ch;
  }
  flush();
  return out.length ? out : null;
}

const msgIds = (v) => {
  const out = [...(v || '').matchAll(/<([^>]+)>/g)].map((m) => m[1]);
  return out.length ? out : null;
};

/** The Date header as JMAP's Date: local time with the header's own offset. */
function sentAt(v) {
  if (!v) return null;
  const t = Date.parse(v);
  if (!Number.isFinite(t)) return null;
  const m = /([+-])(\d{2})(\d{2})\s*(?:\(.*\))?\s*$/.exec(v);
  const mins = m ? (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3])) : 0;
  if (!mins) return new Date(t).toISOString().replace(/\.\d{3}Z$/, 'Z');
  const local = new Date(t + mins * 60000).toISOString().replace(/\.\d{3}Z$/, '');
  return `${local}${m[1]}${m[2]}:${m[3]}`;
}

function contentType(v) {
  const parts = (v || 'text/plain').split(';');
  const params = {};
  for (const p of parts.slice(1)) {
    const eq = p.indexOf('=');
    if (eq > 0) params[p.slice(0, eq).trim().toLowerCase()] = p.slice(eq + 1).trim().replace(/^"(.*)"$/, '$1');
  }
  return { type: parts[0].trim().toLowerCase(), params };
}

function decodeBody(body, encoding) {
  const e = (encoding || '').toLowerCase();
  if (e === 'base64') return Buffer.from(body, 'base64');
  if (e === 'quoted-printable') {
    return Buffer.from(body.replace(/=\r?\n/g, '').replace(/=([0-9A-Fa-f]{2})/g, (_m, h) => String.fromCharCode(parseInt(h, 16))), 'latin1');
  }
  return Buffer.from(body, 'latin1');
}

/** The body tree, with each leaf's decoded bytes kept beside it. */
function structure(latin1, counter, depth = 0) {
  const { headers, body } = splitHeaders(latin1);
  const ct = contentType(headers.get('content-type'));
  const disposition = (headers.get('content-disposition') || '').split(';')[0].trim().toLowerCase() || null;
  const part = { partId: null, blobId: null, size: 0, name: ct.params.name ?? null, type: ct.type, charset: ct.params.charset ?? null, disposition, cid: null, language: null, location: null };
  if (ct.type.startsWith('multipart/') && ct.params.boundary && depth < 20) {
    const pieces = body.split(new RegExp(`(?:^|\\r?\\n)--${ct.params.boundary.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:--)?[ \\t]*(?:\\r?\\n|$)`));
    part.subParts = pieces.slice(1).filter((p) => p.trim() !== '').map((p) => structure(p, counter, depth + 1));
  } else {
    part.partId = String(++counter.n);
    part.bytes = decodeBody(body, headers.get('content-transfer-encoding'));
    part.size = part.bytes.length;
  }
  return part;
}

function leaves(part, out = []) {
  if (part.subParts) for (const p of part.subParts) leaves(p, out); else out.push(part);
  return out;
}

function parseRaw(buf) {
  const latin1 = buf.toString('latin1');
  const { headers } = splitHeaders(latin1);
  const tree = structure(latin1, { n: 0 });
  const all = leaves(tree);
  const textPart = all.find((p) => p.type === 'text/plain' && p.disposition !== 'attachment');
  const bodyText = textPart ? textPart.bytes.toString('utf8') : '';
  return {
    messageId: msgIds(headers.get('message-id')),
    inReplyTo: msgIds(headers.get('in-reply-to')),
    references: msgIds(headers.get('references')),
    from: addresses(headers.get('from')),
    to: addresses(headers.get('to')),
    cc: addresses(headers.get('cc')),
    bcc: addresses(headers.get('bcc')),
    subject: headers.has('subject') ? decodeWords(headers.get('subject')).replace(/\s+/g, ' ').trim() : null,
    sentAt: sentAt(headers.get('date')),
    hasAttachment: all.some((p) => p.disposition === 'attachment'),
    preview: bodyText.replace(/\s+/g, ' ').trim().slice(0, 256),
    bodyText,
    tree,
  };
}

function bodyPart(part, props) {
  const out = {};
  for (const k of props) {
    if (k === 'subParts') out.subParts = part.subParts ? part.subParts.map((p) => bodyPart(p, props)) : null;
    else if (has(part, k) && k !== 'bytes') out[k] = part[k];
  }
  return out;
}

// ───────────────────────────────────────────────────────────────── the store

const iso = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');

function createStore({ futureRelease, now = () => Date.now() }) {
  const state = { Mailbox: 0, Email: 0, EmailSubmission: 0, Identity: 0 };
  const log = { Mailbox: [], Email: [], EmailSubmission: [], Identity: [] };
  const floor = { Mailbox: 0, Email: 0, EmailSubmission: 0, Identity: 0 };
  const mailboxes = new Map();
  const emails = new Map();
  const blobs = new Map();
  const identities = new Map();
  const submissions = [];
  const threads = new Map();
  let seq = 0;
  let clock = Date.UTC(2026, 10, 30, 12, 0, 0);

  const bump = (type, id, kind) => { state[type]++; log[type].push({ n: state[type], id, kind }); };
  const touchBoxes = (ids) => { for (const id of new Set(ids)) if (mailboxes.has(id)) bump('Mailbox', id, 'u'); };

  const store = {
    mailboxes, emails, blobs, identities, submissions, futureRelease, now,
    /** A submission's undoStatus now: a held one is pending until its time. */
    undoStatus: (sub) => (sub.undoStatus === 'canceled' ? 'canceled' : sub.sendAt > now() ? 'pending' : 'final'),
    state: (type) => String(state[type]),
    touch: bump,
    /** Drop the change log: every earlier state now gets cannotCalculateChanges. */
    forget(type) { floor[type] = state[type]; log[type].length = 0; },

    addMailbox({ id, name, role = null, parentId = null, sortOrder = 0 }) {
      const mid = id ?? `mb${++seq}`;
      mailboxes.set(mid, { id: mid, name, role, parentId, sortOrder });
      bump('Mailbox', mid, 'c');
      return mid;
    },
    mailboxId(role) {
      for (const m of mailboxes.values()) if (m.role === role) return m.id;
      throw new Error(`no mailbox with role ${role}`);
    },
    addBlob(bytes, type = 'application/octet-stream') {
      const id = `B${++seq}`;
      blobs.set(id, { bytes: Buffer.from(bytes), type });
      return id;
    },
    /** `raw` is a Buffer or a binary string. `mailbox` is a role or an id. */
    addEmail(raw, { mailbox = 'inbox', mailboxIds, keywords = {}, receivedAt, blobId } = {}) {
      const bytes = typeof raw === 'string' ? Buffer.from(raw, 'latin1') : Buffer.from(raw);
      const boxes = mailboxIds ?? [mailboxes.has(mailbox) ? mailbox : store.mailboxId(mailbox)];
      const parsed = parseRaw(bytes);
      const id = `M${++seq}`;
      const keys = [...(parsed.references ?? []), ...(parsed.inReplyTo ?? []), ...(parsed.messageId ?? [])];
      let threadId = keys.map((k) => threads.get(k)).find(Boolean);
      if (!threadId) threadId = `T${++seq}`;
      for (const k of keys) threads.set(k, threadId);
      clock += 1000;
      emails.set(id, {
        id, blobId: blobId ?? store.addBlob(bytes, 'message/rfc822'), threadId,
        mailboxIds: new Set(boxes), keywords: new Set(Object.keys(keywords).filter((k) => keywords[k])),
        size: bytes.length, receivedAt: receivedAt ?? clock, parsed,
      });
      bump('Email', id, 'c');
      touchBoxes(boxes);
      return id;
    },
    /** Replace an email's keywords and/or mailboxes (arrays of names / ids). */
    updateEmail(id, { keywords, mailboxIds }) {
      const e = emails.get(id);
      if (!e) throw new Error(`no email ${id}`);
      const before = [...e.mailboxIds];
      if (keywords) e.keywords = new Set(keywords);
      if (mailboxIds) e.mailboxIds = new Set(mailboxIds);
      bump('Email', id, 'u');
      touchBoxes([...before, ...e.mailboxIds]);
    },
    destroyEmail(id) {
      const e = emails.get(id);
      if (!e) throw new Error(`no email ${id}`);
      emails.delete(id);
      bump('Email', id, 'd');
      touchBoxes([...e.mailboxIds]);
    },
    emailsIn(mailboxId) {
      return [...emails.values()].filter((e) => e.mailboxIds.has(mailboxId)).map((e) => e.id);
    },

    changes(type, since, maxChanges) {
      const n = /^\d+$/.test(String(since)) ? Number(since) : NaN;
      if (!Number.isFinite(n) || n > state[type] || n < floor[type]) throw new MethodError('cannotCalculateChanges');
      const max = typeof maxChanges === 'number' && maxChanges > 0 ? Math.floor(maxChanges) : Infinity;
      const net = new Map();         // id → 'c' | 'u' | 'd'; absent = created and destroyed in range
      const gone = new Set();
      let upto = n, more = false;
      for (const entry of log[type]) {
        if (entry.n <= n) continue;
        if (!net.has(entry.id) && !gone.has(entry.id) && net.size >= max) { more = true; break; }
        const was = net.get(entry.id);
        if (entry.kind === 'c') net.set(entry.id, 'c');
        else if (entry.kind === 'u') net.set(entry.id, was === 'c' ? 'c' : 'u');
        else if (was === 'c') { net.delete(entry.id); gone.add(entry.id); }
        else net.set(entry.id, 'd');
        upto = entry.n;
      }
      const pick = (k) => [...net].filter(([, v]) => v === k).map(([id]) => id);
      return {
        oldState: String(n), newState: String(more ? upto : state[type]), hasMoreChanges: more,
        created: pick('c'), updated: pick('u'), destroyed: pick('d'),
      };
    },
  };

  identities.set('I1', { id: 'I1', name: 'Mock User', email: 'me@mock.test', replyTo: null, bcc: null, textSignature: '', htmlSignature: '', mayDelete: false });
  return store;
}

// ─────────────────────────────────────────────────────────────── the methods

const EMAIL_PROPS = new Set([
  'id', 'blobId', 'threadId', 'mailboxIds', 'keywords', 'size', 'receivedAt', 'messageId', 'inReplyTo', 'references',
  'sender', 'from', 'to', 'cc', 'bcc', 'replyTo', 'subject', 'sentAt', 'hasAttachment', 'preview', 'bodyStructure',
  'attachments', 'textBody', 'htmlBody', 'bodyValues',
]);
const BODY_PROPS = new Set(['partId', 'blobId', 'size', 'name', 'type', 'charset', 'disposition', 'cid', 'language', 'location', 'subParts']);
const DEFAULT_BODY_PROPS = ['partId', 'blobId', 'size', 'name', 'type', 'charset', 'disposition', 'cid', 'language', 'location'];

function emailObject(e, props, bodyProps) {
  const p = e.parsed;
  const out = {};
  for (const k of props) {
    if (k === 'mailboxIds') out[k] = Object.fromEntries([...e.mailboxIds].map((id) => [id, true]));
    else if (k === 'keywords') out[k] = Object.fromEntries([...e.keywords].map((id) => [id, true]));
    else if (k === 'receivedAt') out[k] = iso(e.receivedAt);
    else if (k === 'bodyStructure') out[k] = bodyPart(p.tree, bodyProps);
    else if (k === 'attachments') out[k] = leaves(p.tree).filter((l) => l.disposition === 'attachment' || !/^text\/(plain|html)$/.test(l.type)).map((l) => bodyPart(l, bodyProps));
    else if (k === 'textBody' || k === 'htmlBody') out[k] = leaves(p.tree).filter((l) => l.type === (k === 'textBody' ? 'text/plain' : 'text/html')).map((l) => bodyPart(l, bodyProps));
    else if (k === 'bodyValues') out[k] = {};
    else if (k === 'sender' || k === 'replyTo') out[k] = null;
    else if (has(e, k)) out[k] = e[k];
    else out[k] = p[k] ?? null;
  }
  return out;
}

function needAccount(ctx, args) {
  if (!isObj(args)) throw new MethodError('invalidArguments');
  if (args.accountId !== ctx.accountId) throw new MethodError('accountNotFound');
}

function getIds(ctx, args, all) {
  if (args.ids === null || args.ids === undefined) return all;
  if (!Array.isArray(args.ids) || args.ids.some((x) => typeof x !== 'string')) throw new MethodError('invalidArguments');
  if (args.ids.length > ctx.limits.maxObjectsInGet) throw new MethodError('requestTooLarge');
  return args.ids;
}

function pickProps(args, key, known, fallback) {
  const v = args[key];
  if (v === null || v === undefined) return fallback;
  if (!Array.isArray(v) || v.some((k) => !known.has(k))) throw new MethodError('invalidArguments');
  return v;
}

/** Apply a PatchObject to an email; throws SetError. Changes nothing on error. */
function patchEmail(ctx, e, patch) {
  if (!isObj(patch)) throw new SetError('invalidPatch');
  let boxes = new Set(e.mailboxIds), keys = new Set(e.keywords);
  for (const [path, value] of Object.entries(patch)) {
    const slash = path.indexOf('/');
    const prop = slash < 0 ? path : path.slice(0, slash);
    const member = slash < 0 ? null : path.slice(slash + 1).replace(/~1/g, '/').replace(/~0/g, '~');
    if (prop !== 'mailboxIds' && prop !== 'keywords') throw new SetError('invalidProperties', { properties: [prop] });
    if (member === null) {
      if (!isObj(value) || Object.values(value).some((x) => x !== true)) throw new SetError('invalidProperties', { properties: [prop] });
      if (prop === 'mailboxIds') boxes = new Set(Object.keys(value)); else keys = new Set(Object.keys(value));
    } else {
      if (value !== true && value !== null) throw new SetError('invalidPatch');
      const target = prop === 'mailboxIds' ? boxes : keys;
      if (value) target.add(member); else target.delete(member);
    }
  }
  if (!boxes.size || [...boxes].some((id) => !ctx.store.mailboxes.has(id))) throw new SetError('invalidProperties', { properties: ['mailboxIds'] });
  ctx.store.updateEmail(e.id, { keywords: [...keys], mailboxIds: [...boxes] });
}

function emailSet(ctx, args) {
  const { store } = ctx;
  if (args.ifInState !== undefined && args.ifInState !== null && args.ifInState !== store.state('Email')) throw new MethodError('stateMismatch');
  const n = Object.keys(args.create ?? {}).length + Object.keys(args.update ?? {}).length + (args.destroy ?? []).length;
  if (n > ctx.limits.maxObjectsInSet) throw new MethodError('requestTooLarge');
  const oldState = store.state('Email');
  const out = { accountId: ctx.accountId, oldState, created: null, updated: null, destroyed: null, notCreated: null, notUpdated: null, notDestroyed: null };
  for (const cid of Object.keys(args.create ?? {})) (out.notCreated ??= {})[cid] = { type: 'forbidden', description: 'the mock creates email by Email/import only' };
  for (const [id, patch] of Object.entries(args.update ?? {})) {
    try {
      const e = store.emails.get(id);
      if (!e) throw new SetError('notFound');
      patchEmail(ctx, e, patch);
      (out.updated ??= {})[id] = null;
    } catch (err) {
      if (!(err instanceof SetError)) throw err;
      (out.notUpdated ??= {})[id] = { type: err.type, ...err.more };
    }
  }
  for (const id of args.destroy ?? []) {
    if (store.emails.has(id)) { store.destroyEmail(id); (out.destroyed ??= []).push(id); }
    else (out.notDestroyed ??= {})[id] = { type: 'notFound' };
  }
  out.newState = store.state('Email');
  return out;
}

const METHODS = {
  'Core/echo': { cap: CORE, run: (_ctx, args) => args },

  'Mailbox/get': { cap: MAIL, run(ctx, args) {
    needAccount(ctx, args);
    const { store } = ctx;
    const known = new Set(['id', 'name', 'parentId', 'role', 'sortOrder', 'totalEmails', 'unreadEmails', 'totalThreads', 'unreadThreads', 'myRights', 'isSubscribed']);
    const props = pickProps(args, 'properties', known, [...known]);
    const list = [], notFound = [];
    for (const id of getIds(ctx, args, [...store.mailboxes.keys()])) {
      const m = store.mailboxes.get(id);
      if (!m) { notFound.push(id); continue; }
      const inBox = [...store.emails.values()].filter((e) => e.mailboxIds.has(id));
      const full = {
        ...m, totalEmails: inBox.length, unreadEmails: inBox.filter((e) => !e.keywords.has('$seen')).length,
        totalThreads: new Set(inBox.map((e) => e.threadId)).size, unreadThreads: 0, isSubscribed: true,
        myRights: { mayReadItems: true, mayAddItems: true, mayRemoveItems: true, maySetSeen: true, maySetKeywords: true, mayCreateChild: true, mayRename: true, mayDelete: true, maySubmit: true },
      };
      list.push(Object.fromEntries(['id', ...props.filter((k) => k !== 'id')].map((k) => [k, full[k]])));
    }
    return { accountId: ctx.accountId, state: store.state('Mailbox'), list, notFound };
  } },

  'Mailbox/changes': { cap: MAIL, run(ctx, args) {
    needAccount(ctx, args);
    return { accountId: ctx.accountId, ...ctx.store.changes('Mailbox', args.sinceState, args.maxChanges), updatedProperties: null };
  } },

  'Email/changes': { cap: MAIL, run(ctx, args) {
    needAccount(ctx, args);
    return { accountId: ctx.accountId, ...ctx.store.changes('Email', args.sinceState, args.maxChanges) };
  } },

  'Email/get': { cap: MAIL, run(ctx, args) {
    needAccount(ctx, args);
    const { store } = ctx;
    const props = pickProps(args, 'properties', EMAIL_PROPS, [...EMAIL_PROPS].filter((k) => k !== 'bodyStructure' && k !== 'bodyValues'));
    const bodyProps = pickProps(args, 'bodyProperties', BODY_PROPS, DEFAULT_BODY_PROPS);
    const list = [], notFound = [];
    for (const id of getIds(ctx, args, [...store.emails.keys()])) {
      const e = store.emails.get(id);
      if (e) list.push(emailObject(e, ['id', ...props.filter((k) => k !== 'id')], bodyProps)); else notFound.push(id);
    }
    return { accountId: ctx.accountId, state: store.state('Email'), list, notFound };
  } },

  'Email/query': { cap: MAIL, run(ctx, args) {
    needAccount(ctx, args);
    const { store } = ctx;
    const filter = args.filter ?? {};
    if (!isObj(filter)) throw new MethodError('invalidArguments');
    for (const k of Object.keys(filter)) if (k !== 'inMailbox' && k !== 'text') throw new MethodError('unsupportedFilter');
    for (const s of args.sort ?? []) if (!isObj(s) || s.property !== 'receivedAt') throw new MethodError('unsupportedSort');
    const ascending = (args.sort ?? [])[0]?.isAscending === true;
    const needle = typeof filter.text === 'string' ? filter.text.toLowerCase() : null;
    let hits = [...store.emails.values()];
    if (filter.inMailbox !== undefined) hits = hits.filter((e) => e.mailboxIds.has(filter.inMailbox));
    if (needle !== null) {
      hits = hits.filter((e) => [e.parsed.subject ?? '', e.parsed.bodyText, ...[...(e.parsed.from ?? []), ...(e.parsed.to ?? [])].flatMap((a) => [a.name ?? '', a.email])]
        .some((s) => s.toLowerCase().includes(needle)));
    }
    hits.sort((a, b) => (a.receivedAt - b.receivedAt || (a.id < b.id ? -1 : 1)) * (ascending ? 1 : -1));
    const position = Number.isInteger(args.position) ? (args.position < 0 ? Math.max(0, hits.length + args.position) : args.position) : 0;
    const limit = Math.min(Number.isInteger(args.limit) && args.limit >= 0 ? args.limit : ctx.limits.maxQueryLimit, ctx.limits.maxQueryLimit);
    const out = {
      accountId: ctx.accountId, queryState: store.state('Email'), canCalculateChanges: false, position,
      ids: hits.slice(position, position + limit).map((e) => e.id),
    };
    if (args.calculateTotal === true) out.total = hits.length;
    if (limit !== args.limit) out.limit = limit;
    return out;
  } },

  'Email/set': { cap: MAIL, run(ctx, args) { needAccount(ctx, args); return emailSet(ctx, args); } },

  'Email/import': { cap: MAIL, run(ctx, args) {
    needAccount(ctx, args);
    const { store } = ctx;
    if (!isObj(args.emails)) throw new MethodError('invalidArguments');
    const oldState = store.state('Email');
    const out = { accountId: ctx.accountId, oldState, created: null, notCreated: null };
    for (const [cid, spec] of Object.entries(args.emails)) {
      try {
        if (!isObj(spec) || !isObj(spec.mailboxIds)) throw new SetError('invalidProperties', { properties: ['mailboxIds'] });
        const blob = store.blobs.get(spec.blobId);
        if (!blob) throw new SetError('blobNotFound', { notFound: [spec.blobId] });
        const boxes = Object.keys(spec.mailboxIds).filter((k) => spec.mailboxIds[k] === true);
        if (!boxes.length || boxes.some((id) => !store.mailboxes.has(id))) throw new SetError('invalidProperties', { properties: ['mailboxIds'] });
        const { headers } = splitHeaders(blob.bytes.toString('latin1'));
        if (!headers.size) throw new SetError('invalidEmail');
        const received = spec.receivedAt ? Date.parse(spec.receivedAt) : undefined;
        const id = store.addEmail(blob.bytes, { mailboxIds: boxes, keywords: spec.keywords ?? {}, receivedAt: Number.isFinite(received) ? received : undefined, blobId: spec.blobId });
        const e = store.emails.get(id);
        (out.created ??= {})[cid] = { id, blobId: e.blobId, threadId: e.threadId, size: e.size };
        ctx.createdIds[cid] = id;
      } catch (err) {
        if (!(err instanceof SetError)) throw err;
        (out.notCreated ??= {})[cid] = { type: err.type, ...err.more };
      }
    }
    out.newState = store.state('Email');
    return out;
  } },

  'Identity/get': { cap: SUBMISSION, run(ctx, args) {
    needAccount(ctx, args);
    const { store } = ctx;
    const known = new Set(['id', 'name', 'email', 'replyTo', 'bcc', 'textSignature', 'htmlSignature', 'mayDelete']);
    const props = pickProps(args, 'properties', known, [...known]);
    const list = [], notFound = [];
    for (const id of getIds(ctx, args, [...store.identities.keys()])) {
      const i = store.identities.get(id);
      if (i) list.push(Object.fromEntries(['id', ...props.filter((k) => k !== 'id')].map((k) => [k, i[k]]))); else notFound.push(id);
    }
    return { accountId: ctx.accountId, state: store.state('Identity'), list, notFound };
  } },

  'EmailSubmission/get': { cap: SUBMISSION, run(ctx, args) {
    needAccount(ctx, args);
    const { store } = ctx;
    const all = store.submissions.map((s) => ({ id: s.id, emailId: s.emailId, identityId: s.identityId, threadId: s.threadId, envelope: s.envelope, sendAt: iso(s.sendAt), undoStatus: store.undoStatus(s) }));
    const ids = getIds(ctx, args, all.map((s) => s.id));
    return { accountId: ctx.accountId, state: store.state('EmailSubmission'), list: all.filter((s) => ids.includes(s.id)), notFound: ids.filter((id) => !all.some((s) => s.id === id)) };
  } },

  'EmailSubmission/query': { cap: SUBMISSION, run(ctx, args) {
    needAccount(ctx, args);
    const { store } = ctx;
    const f = args.filter ?? {};
    if (!isObj(f) || Object.keys(f).some((k) => !['identityIds', 'emailIds', 'threadIds', 'undoStatus', 'before', 'after'].includes(k))) throw new MethodError('unsupportedFilter');
    let list = store.submissions.filter((s) => {
      if (f.undoStatus !== undefined && store.undoStatus(s) !== f.undoStatus) return false;
      if (Array.isArray(f.emailIds) && !f.emailIds.includes(s.emailId)) return false;
      if (Array.isArray(f.identityIds) && !f.identityIds.includes(s.identityId)) return false;
      if (Array.isArray(f.threadIds) && !f.threadIds.includes(s.threadId)) return false;
      if (f.before !== undefined && !(s.sendAt < Date.parse(f.before))) return false;
      if (f.after !== undefined && !(s.sendAt >= Date.parse(f.after))) return false;
      return true;
    });
    for (const c of args.sort ?? []) {
      if (!isObj(c) || !['emailId', 'threadId', 'sentAt'].includes(c.property)) throw new MethodError('unsupportedSort');
    }
    list = list.slice().sort((a, b) => a.sendAt - b.sendAt);
    const position = Number.isInteger(args.position) && args.position >= 0 ? args.position : 0;
    const limit = Math.min(Number.isInteger(args.limit) && args.limit >= 0 ? args.limit : ctx.limits.maxQueryLimit, ctx.limits.maxQueryLimit);
    const ids = list.slice(position, position + limit).map((s) => s.id);
    return { accountId: ctx.accountId, queryState: store.state('EmailSubmission'), canCalculateChanges: false, position, ids, total: list.length };
  } },

  'EmailSubmission/set': { cap: SUBMISSION, run(ctx, args) {
    needAccount(ctx, args);
    const { store } = ctx;
    const oldState = store.state('EmailSubmission');
    const out = { accountId: ctx.accountId, oldState, created: null, updated: null, destroyed: null, notCreated: null, notUpdated: null, notDestroyed: null };
    const made = {};
    for (const [cid, spec] of Object.entries(args.create ?? {})) {
      try {
        if (!isObj(spec)) throw new SetError('invalidProperties');
        let emailId = spec.emailId;
        if (typeof emailId === 'string' && emailId[0] === '#') emailId = ctx.createdIds[emailId.slice(1)];
        const e = store.emails.get(emailId);
        if (!e) throw new SetError('invalidProperties', { properties: ['emailId'] });
        const identity = store.identities.get(spec.identityId);
        if (!identity) throw new SetError('invalidProperties', { properties: ['identityId'] });
        let envelope = spec.envelope ?? null;
        let sendAt = store.now();
        if (envelope !== null) {
          if (!isObj(envelope) || !isObj(envelope.mailFrom) || !Array.isArray(envelope.rcptTo)) throw new SetError('invalidProperties', { properties: ['envelope'] });
          const params = envelope.mailFrom.parameters ?? {};
          const until = params.HOLDUNTIL, holdFor = params.HOLDFOR;
          if (until !== undefined || holdFor !== undefined) {
            // FUTURERELEASE (RFC 4865) only when the account advertises it.
            if (!(store.futureRelease > 0)) throw new SetError('invalidProperties', { properties: ['envelope'], description: 'FUTURERELEASE is not offered' });
            sendAt = until !== undefined ? Date.parse(until) : store.now() + Number(holdFor) * 1000;
            if (!Number.isFinite(sendAt) || sendAt - store.now() > store.futureRelease * 1000) throw new SetError('invalidProperties', { properties: ['envelope'] });
          }
        } else {
          const rcpt = [...(e.parsed.to ?? []), ...(e.parsed.cc ?? []), ...(e.parsed.bcc ?? [])];
          envelope = { mailFrom: { email: identity.email, parameters: null }, rcptTo: rcpt.map((a) => ({ email: a.email, parameters: null })) };
        }
        if (!envelope.rcptTo.length) throw new SetError('noRecipients');
        const id = `S${store.submissions.length + 1}`;
        store.touch('EmailSubmission', id, 'c');
        store.submissions.push({ id, emailId: e.id, identityId: identity.id, threadId: e.threadId, envelope, sendAt, undoStatus: sendAt > store.now() ? 'pending' : 'final' });
        (out.created ??= {})[cid] = { id, threadId: e.threadId, sendAt: iso(sendAt), undoStatus: sendAt > store.now() ? 'pending' : 'final' };
        made[cid] = { id, emailId: e.id };
        ctx.createdIds[cid] = id;
      } catch (err) {
        if (!(err instanceof SetError)) throw err;
        (out.notCreated ??= {})[cid] = { type: err.type, ...err.more };
      }
    }
    // update: RFC 8621 §7.5, only undoStatus, and only pending → canceled.
    for (const [id, patch] of Object.entries(args.update ?? {})) {
      const sub = store.submissions.find((x) => x.id === id);
      if (!sub) { (out.notUpdated ??= {})[id] = { type: 'notFound' }; continue; }
      if (!isObj(patch) || Object.keys(patch).some((k) => k !== 'undoStatus') || patch.undoStatus !== 'canceled') {
        (out.notUpdated ??= {})[id] = { type: 'invalidProperties', properties: ['undoStatus'] };
        continue;
      }
      if (store.undoStatus(sub) !== 'pending') { (out.notUpdated ??= {})[id] = { type: 'cannotUnsend' }; continue; }
      sub.undoStatus = 'canceled';
      store.touch('EmailSubmission', id, 'u');
      (out.updated ??= {})[id] = null;
    }
    out.newState = store.state('EmailSubmission');
    // onSuccessUpdateEmail / onSuccessDestroyEmail: keyed by a submission id,
    // or by "#creationId"; applied through an implicit Email/set whose answer
    // follows this one under the same call id.
    const emailOf = (key) => (key[0] === '#' ? made[key.slice(1)]?.emailId : store.submissions.find((s) => s.id === key)?.emailId);
    const succeeded = (key) => key[0] === '#' || (out.updated && Object.prototype.hasOwnProperty.call(out.updated, key));
    const update = {};
    for (const [key, patch] of Object.entries(args.onSuccessUpdateEmail ?? {})) { const id = succeeded(key) && emailOf(key); if (id) update[id] = patch; }
    const destroy = (args.onSuccessDestroyEmail ?? []).map(emailOf).filter(Boolean);
    if (!Object.keys(update).length && !destroy.length) return out;
    return [['EmailSubmission/set', out], ['Email/set', emailSet(ctx, { update, destroy })]];
  } },
};

// ────────────────────────────────────────────────────── the request envelope

function pointer(value, path) {
  if (typeof path !== 'string' || (path !== '' && path[0] !== '/')) return undefined;
  const walk = (v, tokens) => {
    if (!tokens.length) return v;
    const [t, ...rest] = tokens;
    if (Array.isArray(v)) {
      if (t === '*') {
        const out = [];
        for (const item of v) {
          const r = walk(item, rest);
          if (r === undefined) return undefined;
          if (Array.isArray(r)) out.push(...r); else out.push(r);
        }
        return out;
      }
      return /^\d+$/.test(t) && Number(t) < v.length ? walk(v[Number(t)], rest) : undefined;
    }
    return isObj(v) && has(v, t) ? walk(v[t], rest) : undefined;
  };
  return walk(value, path === '' ? [] : path.slice(1).split('/').map((t) => t.replace(/~1/g, '/').replace(/~0/g, '~')));
}

function resolveRefs(args, responses) {
  const out = {};
  for (const [k, v] of Object.entries(args)) {
    if (k[0] !== '#') { out[k] = v; continue; }
    if (has(args, k.slice(1))) throw new MethodError('invalidArguments');
    const src = isObj(v) ? responses.find((r) => r[2] === v.resultOf && r[0] === v.name) : null;
    const got = src ? pointer(src[1], v.path) : undefined;
    if (got === undefined) throw new MethodError('invalidResultReference');
    out[k.slice(1)] = got;
  }
  return out;
}

class RequestError extends Error {
  constructor(status, type, more = {}) { super(type); this.status = status; this.type = type; this.more = more; }
}

function runApi(ctx, text, fault) {
  let req;
  try { req = JSON.parse(text); } catch { throw new RequestError(400, 'notJSON'); }
  if (!isObj(req) || !Array.isArray(req.using) || !Array.isArray(req.methodCalls)
    || req.methodCalls.some((c) => !Array.isArray(c) || c.length !== 3 || typeof c[0] !== 'string' || !isObj(c[1]) || typeof c[2] !== 'string')) {
    throw new RequestError(400, 'notRequest');
  }
  const offered = new Set([CORE, MAIL, SUBMISSION]);
  if (req.using.some((u) => !offered.has(u))) throw new RequestError(400, 'unknownCapability');
  if (req.methodCalls.length > ctx.limits.maxCallsInRequest) throw new RequestError(400, 'limit', { limit: 'maxCallsInRequest' });
  const run = { ...ctx, createdIds: isObj(req.createdIds) ? { ...req.createdIds } : {} };
  const responses = [];
  for (const [name, args, callId] of req.methodCalls) {
    try {
      if (fault && fault.name === name) throw new MethodError(fault.type ?? 'serverFail', fault.description ? { description: fault.description } : {});
      const m = has(METHODS, name) ? METHODS[name] : null;
      if (!m || !req.using.includes(m.cap)) throw new MethodError('unknownMethod');
      const result = m.run(run, resolveRefs(args, responses));
      if (Array.isArray(result)) for (const [n, a] of result) responses.push([n, a, callId]);
      else responses.push([name, result, callId]);
    } catch (err) {
      if (!(err instanceof MethodError)) throw err;
      responses.push(['error', { type: err.type, ...err.more }, callId]);
    }
  }
  return { methodResponses: responses, sessionState: 's1' };
}

// ───────────────────────────────────────────────────────────────── the server

export async function startJmapMock(opts = {}) {
  const token = opts.token ?? `mock-${randomBytes(12).toString('hex')}`;
  const accountId = opts.accountId ?? 'u1';
  const limits = {
    maxObjectsInGet: opts.maxObjectsInGet ?? 50,
    maxObjectsInSet: opts.maxObjectsInSet ?? 50,
    maxCallsInRequest: opts.maxCallsInRequest ?? 16,
    maxSizeUpload: opts.maxSizeUpload ?? 10 * 1024 * 1024,
    maxQueryLimit: opts.maxQueryLimit ?? 100,
  };
  const store = createStore({ futureRelease: opts.futureRelease ?? 0, now: opts.now });
  if (opts.seed !== false) {
    store.addMailbox({ id: 'mb-inbox', name: 'Inbox', role: 'inbox', sortOrder: 1 });
    store.addMailbox({ id: 'mb-drafts', name: 'Drafts', role: 'drafts', sortOrder: 2 });
    store.addMailbox({ id: 'mb-sent', name: 'Sent', role: 'sent', sortOrder: 3 });
    store.addMailbox({ id: 'mb-archive', name: 'Archive', role: 'archive', sortOrder: 4 });
    store.addMailbox({ id: 'mb-trash', name: 'Trash', role: 'trash', sortOrder: 5 });
    store.addMailbox({ id: 'mb-junk', name: 'Junk', role: 'junk', sortOrder: 6 });
    store.addMailbox({ id: 'mb-projects', name: 'Projects', role: null, parentId: 'mb-archive', sortOrder: 7 });
  }

  const requests = [];
  const queue = [];
  const timers = new Set();
  let base = '';

  const sessionDoc = () => ({
    capabilities: {
      [CORE]: {
        maxSizeUpload: limits.maxSizeUpload, maxConcurrentUpload: 4, maxSizeRequest: 10 * 1024 * 1024, maxConcurrentRequests: 4,
        maxCallsInRequest: limits.maxCallsInRequest, maxObjectsInGet: limits.maxObjectsInGet, maxObjectsInSet: limits.maxObjectsInSet,
        collationAlgorithms: ['i;ascii-casemap'],
      },
      [MAIL]: {},
      [SUBMISSION]: {},
    },
    accounts: {
      [accountId]: {
        name: 'me@mock.test', isPersonal: true, isReadOnly: false,
        accountCapabilities: {
          [CORE]: {},
          [MAIL]: { maxMailboxesPerEmail: null, maxMailboxDepth: 10, maxSizeMailboxName: 200, maxSizeAttachmentsPerEmail: 50000000, emailQuerySortOptions: ['receivedAt'], mayCreateTopLevelMailbox: true },
          [SUBMISSION]: { maxDelayedSend: store.futureRelease, submissionExtensions: store.futureRelease > 0 ? { FUTURERELEASE: [] } : {} },
        },
      },
    },
    primaryAccounts: { [CORE]: accountId, [MAIL]: accountId, [SUBMISSION]: accountId },
    username: 'me@mock.test',
    apiUrl: `${base}/jmap/api/`,
    downloadUrl: `${base}/jmap/download/{accountId}/{blobId}/{name}?type={type}`,
    uploadUrl: `${base}/jmap/upload/{accountId}/`,
    eventSourceUrl: `${base}/jmap/event/?types={types}&closeafter={closeafter}&ping={ping}`,
    state: 's1',
  });

  const cors = (req) => ({
    // Any origin, `null` included (a file:// page). No credentials mode is
    // involved: the token is a header the page sets itself.
    'Access-Control-Allow-Origin': req.headers.origin ?? '*',
    Vary: 'Origin',
    'Access-Control-Expose-Headers': 'Content-Length, Content-Type',
  });

  const send = (req, res, status, headers, body) => {
    if (res.destroyed || res.writableEnded) return;
    res.writeHead(status, { ...cors(req), 'Cache-Control': 'no-store', ...headers });
    res.end(body);
  };
  const sendJson = (req, res, status, value, type = 'application/json; charset=utf-8') =>
    send(req, res, status, { 'Content-Type': type }, typeof value === 'string' ? value : JSON.stringify(value));
  const problem = (req, res, status, type, more = {}) =>
    sendJson(req, res, status, { type: type.includes(':') ? type : ERR + type, status, ...more }, 'application/problem+json');

  const kindOf = (path) => (path === '/jmap/session' || path === '/.well-known/jmap' ? 'session'
    : path === '/jmap/api/' || path === '/jmap/api' ? 'api'
      : path.startsWith('/jmap/download/') ? 'download'
        : path.startsWith('/jmap/upload/') ? 'upload' : 'other');

  const answer = (req, res, body, url) => {
    const kind = kindOf(url.pathname);
    if (req.headers.authorization !== `Bearer ${token}`) {
      return send(req, res, 401, { 'WWW-Authenticate': 'Bearer realm="jmap-mock"', 'Content-Type': 'text/plain' }, 'unauthorized');
    }
    const at = queue.findIndex((f) => !f.on || f.on === kind);
    const fault = at < 0 ? {} : queue.splice(at, 1)[0];
    const go = () => {
      try {
        if (fault.redirect) return send(req, res, fault.status ?? 302, { Location: fault.redirect }, '');
        if (fault.status) {
          if (fault.problem) return problem(req, res, fault.status, fault.problem, fault.detail ? { detail: fault.detail } : {});
          return send(req, res, fault.status, { 'Content-Type': 'text/plain' }, fault.body ?? '');
        }
        if (fault.text !== undefined) return sendJson(req, res, 200, fault.text);
        if (fault.json !== undefined) return sendJson(req, res, 200, fault.json);
        const shape = (v) => (fault.transform ? fault.transform(v) : v);

        if (url.pathname === '/.well-known/jmap' && req.method === 'GET') return send(req, res, 302, { Location: '/jmap/session' }, '');
        if (kind === 'session' && req.method === 'GET') return sendJson(req, res, 200, shape(sessionDoc()));
        if (kind === 'api' && req.method === 'POST') {
          return sendJson(req, res, 200, shape(runApi({ store, accountId, limits }, body.toString('utf8'), fault.methodError)));
        }
        if (kind === 'download' && req.method === 'GET') {
          const [acct, blobId] = url.pathname.slice('/jmap/download/'.length).split('/').map(decodeURIComponent);
          const blob = store.blobs.get(blobId);
          if (acct !== accountId || (!blob && !fault.bytes)) return send(req, res, 404, { 'Content-Type': 'text/plain' }, 'not found');
          const bytes = fault.bytes ?? blob.bytes;
          const headers = { 'Content-Type': url.searchParams.get('type') || 'application/octet-stream' };
          if (fault.declare !== false) headers['Content-Length'] = String(fault.declare ?? bytes.length);
          if (typeof fault.declare === 'number' && fault.declare !== bytes.length) {
            // A length that is a lie: say it and send what there is. Then
            // leave the reader waiting, or with `hangUp` drop the connection.
            res.writeHead(200, { ...cors(req), ...headers });
            res.write(bytes.subarray(0, Math.min(bytes.length, fault.declare)));
            if (fault.hangUp) {
              const t = setTimeout(() => { timers.delete(t); res.destroy(); }, 20);
              timers.add(t);
            }
            return undefined;
          }
          return send(req, res, 200, headers, bytes);
        }
        if (kind === 'upload' && req.method === 'POST') {
          const acct = decodeURIComponent(url.pathname.slice('/jmap/upload/'.length).split('/')[0]);
          if (acct !== accountId) return send(req, res, 404, { 'Content-Type': 'text/plain' }, 'not found');
          if (body.length > limits.maxSizeUpload) return problem(req, res, 413, 'limit', { limit: 'maxSizeUpload' });
          const type = req.headers['content-type'] || 'application/octet-stream';
          const blobId = store.addBlob(body, type);
          return sendJson(req, res, 201, shape({ accountId, blobId, type, size: body.length }));
        }
        return send(req, res, 404, { 'Content-Type': 'text/plain' }, 'not found');
      } catch (err) {
        if (err instanceof RequestError) return problem(req, res, err.status, err.type, err.more);
        return problem(req, res, 500, 'about:blank', { detail: String(err && err.stack || err) });
      }
    };
    if (fault.delayMs) {
      const t = setTimeout(() => { timers.delete(t); go(); }, fault.delayMs);
      timers.add(t);
    } else go();
  };

  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('error', () => {});
    res.on('error', () => {});
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks);
      const url = new URL(req.url, base);
      const json = /json/.test(req.headers['content-type'] || '');
      requests.push({ method: req.method, url: req.url, path: url.pathname, kind: kindOf(url.pathname), headers: { ...req.headers }, body: json ? body.toString('utf8') : null, size: body.length });
      if (req.method === 'OPTIONS') {
        // The preflight a browser sends before a request carrying
        // Authorization. It has no credentials and must not be refused.
        return send(req, res, 204, {
          'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
          'Access-Control-Allow-Headers': req.headers['access-control-request-headers'] ?? 'authorization, content-type, accept',
          'Access-Control-Max-Age': '600',
        }, '');
      }
      answer(req, res, body, url);
    });
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  base = `http://127.0.0.1:${server.address().port}`;

  return {
    url: base,
    sessionUrl: `${base}/jmap/session`,
    wellKnownUrl: `${base}/.well-known/jmap`,
    token,
    accountId,
    store,
    requests,
    limits,
    /** Queue one misbehaviour (see the head of this file). */
    fail(next) { queue.push(next); },
    async close() {
      for (const t of timers) clearTimeout(t);
      timers.clear();
      await new Promise((resolve) => { server.close(() => resolve()); server.closeAllConnections(); });
    },
  };
}
