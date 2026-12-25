// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Read-only sync of JMAP accounts (RFC 8620 / 8621) into the open document,
// and Send through them (sender() and send(); the undo hold is send.ts').
// Send later is a send the SERVER holds (FUTURERELEASE; DECISIONS 2026-12-21,
// "send later is held by the server"): scheduled() lists what it holds, from
// EmailSubmission/query, and cancelScheduled() takes one back into Drafts.
// Neither is ever kept anywhere but memory, and both are forgotten when the
// account goes offline or is signed out.
//
// WHAT GOES WHERE (DECISIONS 2026-12-21, "bento/mail: server mail is a cache").
//   - The FILE holds the account's descriptor { id, kind: 'jmap', name,
//     address, session } and nothing else of it.
//   - The TOKEN is in grants.ts custody: memory only on file://, wrapped in
//     IndexedDB on https. A reload of a local file therefore says "sign in
//     again"; nothing here ever writes a token anywhere else.
//   - The MAIL is the provider's. This device keeps a working copy in the
//     mail cache (cache.ts: memory only on file://), and remote.ts projects it
//     into the open document's folders so the views and the reader work on it
//     unchanged. outgoing.ts leaves it out of every file.
//   - Hosts beyond the session's own origin that the person allowed the token
//     to go to (jmap.ts' endpoint rule) are viewer state: localStorage, keyed
//     by document and account. Not a secret, and not the document's.
//
// WHEN. On open, for every account whose token this device holds; on "Sync
// now"; when the browser comes back online. One run per account at a time; a
// request during a run queues exactly one more.
//
// HOW. Session discovery, Mailbox/get (in full: mailboxes are few), then
// Email/changes from the cached state when there is one, or, the first time
// and whenever the server can no longer list changes, Email/query + Email/get
// for the newest `recent` messages of each mailbox. Each message's source is
// downloaded as RFC 5322 bytes from the download URL, so the reader opens it
// like any message in the file.
//
// Errors become a STATUS per account, never a dialog: a server's own words
// never reach the screen (JmapError carries fixed sentences; the UI maps the
// reason to its own text).
//
// No DOM of its own. `fetch` is injected (the page's by default).

import { openSession, JmapClient, JmapError, type JmapOptions, type RemoteMessage, type ScheduledSend } from './jmap.ts';
import { openCache, CacheError, type AccountCache, type CachedMailbox } from './cache.ts';
import { Grants, chooseBackend, type GrantBackend } from './grants.ts';
import { project, type RemoteBox, type RemoteState } from './remote.ts';
import { uid, type Account } from './model.ts';
import { netFetch, offlineEnabled, onOfflineSwitch } from '../../kernel/src/net.ts';
import type { Store, StoreEvent } from './store.ts';
import { t } from './i18n.ts';

export type SyncState = 'connected' | 'syncing' | 'offline' | 'signedout' | 'error';
/** Why a state is 'error' (or 'offline': 'network', or 'mode' for the person's
 *  own offline switch). The UI words each. */
export type SyncReason = '' | 'auth' | 'network' | 'mode' | 'http' | 'protocol' | 'method' | 'endpoint' | 'cache' | 'unexpected';
export interface AccountStatus { state: SyncState; reason: SyncReason; at: number; messages: number }

/** What a failed connect says: a reason, and for 'endpoint' the host the
 *  server wants the token sent to, which the person may allow. */
export type ConnectResult = { ok: true; id: string } | { ok: false; reason: SyncReason; host?: string };

/** The newest messages kept per mailbox. */
export const RECENT = 500;
const PAGE = 100;
const SOURCES_AT_ONCE = 4;
const CHANGE_ROUNDS = 10;
/** A token shorter than this is refused (grants.ts' own floor). */
export const MIN_TOKEN = 8;

interface Rt {
  acct: Account;
  cache: AccountCache | null;
  boxes: RemoteBox[];
  mail: Map<string, RemoteMessage>;
  raws: Map<string, string>;
  status: AccountStatus;
  running: Promise<void> | null;
  again: boolean;
  loaded: boolean;
  /** The session offers submission (known after a sync). */
  canSubmit: boolean;
  /** Who the account may send as (Identity/get); null until asked. */
  ids: Identity[] | null;
  /** The longest the server holds a message (seconds; 0: it cannot), and
   *  whether a session has said so yet. */
  delayMax: number;
  delayKnown: boolean;
  /** What the server holds for later; null when not known (not asked yet,
   *  offline, signed out). Memory only. */
  scheduled: ScheduledSend[] | null;
  /** How many it held when it last said; null: it never has. */
  lastHeld: number | null;
}

/** A held message, with the account that holds it. */
export interface Scheduled extends ScheduledSend { accountId: string; account: string }

/** A sending identity: `email` may be `*@domain`. */
export interface Identity { id: string; name: string; email: string }

/** Whether a From address can be sent from, and through which account.
 *  `none`: no JMAP account at all; `nomatch`: no account sends as it;
 *  `checking`: an account has not said yet who it sends as; `offline`: nor
 *  can it be asked now. */
export type SendRoute =
  | { ok: true; accountId: string; identityId: string; account: string; delayMax: number }
  | { ok: false; why: 'none' | 'nomatch' | 'checking' | 'offline' | 'signedout' | 'nosubmit' | 'noidentity'; account?: string };

/** Why a send did not go. `maybe`: it is not known whether the server took it. */
export type SendReason = 'signedout' | 'auth' | 'network' | 'mode' | 'refused' | 'mailboxes' | 'maybe' | 'failed'
  /** the server cannot hold it until then (send later) */
  | 'later'
  /** a cancel came too late: the server has already sent it */
  | 'gone';
export class SendError extends Error {
  readonly reason: SendReason;
  constructor(reason: SendReason) {
    super('bento/mail: the message was not sent');
    this.name = 'SendError';
    this.reason = reason;
  }
}

/** Does identity address `id` cover `addr` (both lower case)? */
export function identityCovers(id: string, addr: string): boolean {
  if (!addr || !id) return false;
  if (id === addr) return true;
  return id.startsWith('*@') && addr.endsWith(id.slice(1)) && addr.indexOf('@') === addr.length - id.length + 1;
}

// ───────────────────────────────────────────────────── allowed hosts (viewer)

const hostKey = (docId: string, id: string) => `bento-mail-hosts-${JSON.stringify([docId, id])}`;
export function allowedHosts(docId: string, id: string): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(hostKey(docId, id)) ?? '[]') as unknown;
    return Array.isArray(v) ? v.filter((h): h is string => typeof h === 'string' && /^[a-z0-9.-]{1,253}$/.test(h)) : [];
  } catch { return []; }
}
function setAllowedHosts(docId: string, id: string, hosts: string[]): void {
  try {
    if (hosts.length) localStorage.setItem(hostKey(docId, id), JSON.stringify(hosts));
    else localStorage.removeItem(hostKey(docId, id));
  } catch { /* private mode: asked again next time */ }
}

/** A session address the person typed: https, or http on this machine. */
export function sessionUrlOk(s: string): boolean {
  let u: URL;
  try { u = new URL(s); } catch { return false; }
  if (u.username || u.password) return false;
  return u.protocol === 'https:' || (u.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname));
}

/** No answer: the network's doing, or the person's own offline switch. */
const noAnswer = (): 'network' | 'mode' => (offlineEnabled() ? 'mode' : 'network');

/** An error only the person can end, by signing in or allowing a host. Being
 *  offline does not hide it, and coming back would only meet it again. */
const needsYou = (rt: Rt): boolean => rt.status.state === 'error' && (rt.status.reason === 'auth' || rt.status.reason === 'endpoint');

function reasonOf(e: unknown): { state: SyncState; reason: SyncReason; host?: string } {
  if (e instanceof JmapError) {
    if (e.kind === 'network') return { state: 'offline', reason: noAnswer() };
    if (e.kind === 'protocol' && (e.type === 'endpointHost' || e.type === 'insecureUrl' || e.type === 'redirect' || e.type === 'endpointUrl')) {
      const host = e.type === 'endpointHost' && e.detail && /^[a-z0-9.-]{1,253}$/i.test(e.detail) ? e.detail.toLowerCase() : undefined;
      return host ? { state: 'error', reason: 'endpoint', host } : { state: 'error', reason: 'endpoint' };
    }
    if (e.kind === 'state') return { state: 'error', reason: 'protocol' };
    return { state: 'error', reason: e.kind };
  }
  if (e instanceof CacheError) return { state: 'error', reason: 'cache' };
  return { state: 'error', reason: 'unexpected' };
}

const toBox = (b: CachedMailbox): RemoteBox => ({ id: b.id, name: b.name, role: b.role, parentId: b.parentId, sort: b.sort });

export interface SyncOptions {
  fetch?: typeof fetch;
  backend?: GrantBackend;
  recent?: number;
}

export class SyncEngine {
  #store: Store;
  #fetch: typeof fetch;
  #backend: GrantBackend;
  #grantsDoc = '';
  #grantsFor: Grants | null = null;
  /** Grants are keyed by document: a replaced document (loadDoc) with another
   *  id has its own, never the previous document's. */
  get #grants(): Grants {
    const d = this.#store.doc.docId;
    if (!this.#grantsFor || this.#grantsDoc !== d) { this.#grantsFor = new Grants(d, this.#backend); this.#grantsDoc = d; }
    return this.#grantsFor;
  }
  #recent: number;
  #rt = new Map<string, Rt>();
  #listeners = new Set<() => void>();

  constructor(store: Store, o: SyncOptions = {}) {
    this.#store = store;
    this.#fetch = o.fetch ?? ((input, init) => netFetch(input as string | URL, init));
    this.#backend = o.backend ?? chooseBackend();
    let docId = store.doc.docId;
    this.#recent = Math.max(1, Math.min(RECENT, o.recent ?? RECENT));
    // only accounts the restored document has: the others are for #reconcile, below
    store.onRestore = (doc) => {
      const has = new Set(doc.accounts.map((a) => a.id));
      project(doc, this.#states().filter((s) => has.has(s.accountId)));
    };
    store.on((_doc, why: StoreEvent) => {
      if (why === 'remote' || why === 'saved') return;
      // after the event: a store listener must not change the store mid-emit
      queueMicrotask(() => {
        // Another document (loadDoc): its accounts are its own, with their
        // own cache and sign-ins, even where an account id is the same.
        if (this.#store.doc.docId !== docId) { docId = this.#store.doc.docId; this.#rt.clear(); }
        this.#reconcile();
        if (why !== 'commit') this.#project();
      });
    });
    if (typeof addEventListener === 'function') {
      addEventListener('online', () => {
        for (const rt of this.#rt.values()) if (rt.status.state === 'offline') void this.sync(rt.acct.id);
      });
      addEventListener('offline', () => {
        for (const rt of this.#rt.values()) if (rt.status.state === 'connected') this.#set(rt, 'offline', noAnswer());
      });
      // Offline mode. On: the kernel cuts what is running, and that sync says
      // so itself; the others are told here. Off: catch up.
      onOfflineSwitch((on) => {
        for (const rt of this.#rt.values()) {
          if (on) { if (rt.status.state !== 'signedout' && rt.status.state !== 'syncing' && !needsYou(rt)) this.#set(rt, 'offline', 'mode'); }
          else if (rt.status.state === 'offline' || rt.status.state === 'syncing') void this.sync(rt.acct.id);
        }
        this.#emit();      // what can be sent, and what is said of it, changed
      });
    }
  }

  /** The provider accounts of the open document. */
  accounts(): Account[] {
    return this.#store.doc.accounts.filter((a) => a.kind === 'jmap');
  }

  status(id: string): AccountStatus {
    return this.#rt.get(id)?.status ?? { state: 'signedout', reason: '', at: 0, messages: 0 };
  }

  /** Called on every status change. Returns the unsubscribe. */
  onStatus(fn: () => void): () => void { this.#listeners.add(fn); return () => this.#listeners.delete(fn); }

  /** At boot: show what the cache holds, and sync every account this device
   *  holds a token for. */
  start(): void { this.#reconcile(); }

  /** Check the address and token against the server, then add the account. */
  async connect(o: { session: string; token: string; name?: string; allowHosts?: string[] }): Promise<ConnectResult> {
    if (!sessionUrlOk(o.session)) return { ok: false, reason: 'endpoint' };
    if (o.token.length < MIN_TOKEN) return { ok: false, reason: 'auth' };
    const hosts = [...new Set((o.allowHosts ?? []).map((h) => h.toLowerCase()))];
    const docId = this.#store.doc.docId;
    let session;
    try {
      session = await openSession({ sessionUrl: o.session, token: o.token, fetch: this.#fetch, allowHosts: hosts });
    } catch (e) {
      const r = reasonOf(e);
      return r.host ? { ok: false, reason: r.reason, host: r.host } : { ok: false, reason: r.reason };
    }
    let id = uid('a');
    while (this.#store.doc.accounts.some((a) => a.id === id)) id = uid('a');
    try {
      await this.#grants.put(id, { token: o.token, kind: 'bearer', obtained: Date.now() });
    } catch {
      return { ok: false, reason: 'unexpected' };
    }
    setAllowedHosts(docId, id, hosts);
    const user = session.username;
    let host = '';
    try { host = new URL(o.session).hostname; } catch { /* checked above */ }
    const acct: Account = { id, kind: 'jmap', name: ((o.name ?? '').trim() || user || host).slice(0, 80), session: o.session };
    if (/^[^\s@]+@[^\s@]+$/.test(user)) acct.address = user;
    this.#store.commit((doc) => { doc.accounts.push(acct); }, t('Add account'));
    this.#reconcile();             // starts the first sync: the token is held
    return { ok: true, id };
  }

  /** A token again, for an account the file already names. */
  async signIn(id: string, token: string): Promise<void> {
    const rt = this.#rt.get(id);
    if (!rt) return;
    if (token.length < MIN_TOKEN) { this.#set(rt, 'error', 'auth'); return; }
    await this.#grants.put(id, { token, kind: 'bearer', obtained: Date.now() });
    rt.ids = null;                 // another token may send as someone else
    rt.scheduled = null;
    await this.sync(id);
  }

  /** Forget the token and the cached mail, take the mail out of view, and
   *  remove the descriptor (one undo step; an undo brings back the
   *  descriptor, signed out). */
  async remove(id: string): Promise<void> {
    const rt = this.#rt.get(id);
    this.#rt.delete(id);
    try { await this.#grants.forget(id); } catch { /* the store refused; the token goes with the page */ }
    try { await rt?.cache?.clear(); } catch { /* best effort: a cache is disposable */ }
    setAllowedHosts(this.#store.doc.docId, id, []);
    this.#project();
    if (this.#store.doc.accounts.some((a) => a.id === id)) {
      this.#store.commit((doc) => { doc.accounts = doc.accounts.filter((a) => a.id !== id); }, t('Remove account'));
    }
    this.#emit();
  }

  /** Sync every account (Sync now). */
  syncAll(): Promise<void> {
    return Promise.all(this.accounts().map((a) => this.sync(a.id))).then(() => undefined);
  }

  /** Sync one account. Never throws: the outcome is its status. */
  sync(id: string): Promise<void> {
    const rt = this.#rt.get(id);
    if (!rt) return Promise.resolve();
    if (rt.running) { rt.again = true; return rt.running; }
    const go = async (): Promise<void> => {
      do {
        rt.again = false;
        await this.#run(rt);
      } while (rt.again && this.#rt.get(id) === rt);
    };
    rt.running = go().finally(() => { rt.running = null; });
    return rt.running;
  }

  // ───────────────────────────────────────────────────────────── sending
  // (DECISIONS 2026-12-21, "sending is send-now"; the hold is send.ts')

  /**
   * Which account, if any, can send as `addr` from this device now. `exact`:
   * only an identity of exactly that address (or the account's own address)
   * counts, never a `*@domain` one: an address someone else's message names
   * (an invitation's attendees) is not ours just because our domain covers it.
   */
  sender(addr: string, exact = false): SendRoute {
    const a = addr.trim().toLowerCase();
    const list = [...this.#rt.values()];
    if (!list.length) return { ok: false, why: 'none' };
    const mine = list.find((rt) => rt.ids?.some((i) => (exact ? i.email === a : identityCovers(i.email, a))))
      ?? list.find((rt) => (rt.acct.address ?? '').toLowerCase() === a);
    if (!mine) {
      const pending = list.find((rt) => rt.ids === null && (rt.status.state === 'syncing' || (rt.running && rt.status.state !== 'offline')));
      if (pending) return { ok: false, why: 'checking', account: pending.acct.name };
      const away = list.find((rt) => rt.ids === null && rt.status.state === 'offline');
      return away ? { ok: false, why: 'offline', account: away.acct.name } : { ok: false, why: 'nomatch' };
    }
    const account = mine.acct.name;
    const s = mine.status;
    if (s.state === 'signedout' || (s.state === 'error' && s.reason === 'auth')) return { ok: false, why: 'signedout', account };
    if (mine.ids === null) {
      // before `running`: a run that ended offline has said so, and nothing
      // more is said when it is over
      if (s.state === 'offline') return { ok: false, why: 'offline', account };
      if (s.state === 'syncing' || mine.running) return { ok: false, why: 'checking', account };
      return { ok: false, why: mine.canSubmit || s.state !== 'connected' ? 'noidentity' : 'nosubmit', account };
    }
    if (!mine.canSubmit) return { ok: false, why: 'nosubmit', account };
    const id = mine.ids.find((i) => i.email === a) ?? mine.ids.find((i) => identityCovers(i.email, a));
    if (!id) return { ok: false, why: 'noidentity', account };
    return { ok: true, accountId: mine.acct.id, identityId: id.id, account, delayMax: mine.delayMax };
  }

  /**
   * Send `raw` (already through outgoing()) now: the upload, Email/import into
   * the account's Drafts mailbox, EmailSubmission/set moving it to Sent
   * (jmap.ts send()). Throws SendError. On success a sync follows, which
   * shows the message in Sent. Never retried here.
   */
  async send(o: { accountId: string; identityId: string; raw: string; sendAt?: number }): Promise<void> {
    const { rt, client } = await this.#client(o.accountId);
    try {
      const { draftsId, sentId } = await this.#roles(rt, client);
      await client.send({ raw: o.raw, identityId: o.identityId, draftsId, sentId, ...(o.sendAt !== undefined ? { sendAt: o.sendAt } : {}) });
    } catch (e) {
      if (e instanceof SendError) throw e;
      if (e instanceof JmapError) {
        if (e.type === 'maybeSent') throw new SendError('maybe');
        if (e.type === 'delayedSendUnsupported' || e.type === 'delayedSendTooFar') throw new SendError('later');
        if (e.kind === 'auth') throw new SendError('auth');
        if (e.kind === 'network') throw new SendError(noAnswer());
        if (e.kind === 'method') throw new SendError('refused');
      }
      throw new SendError('failed');
    }
    void this.sync(o.accountId);
  }

  /** What the servers hold for later, soonest first. `unknown` lists the ids
   *  of the accounts that may hold some but cannot be asked now (offline,
   *  signed out, not synced yet). */
  scheduled(): { list: Scheduled[]; unknown: string[] } {
    const list: Scheduled[] = [];
    const unknown: string[] = [];
    for (const rt of this.#rt.values()) {
      if (rt.scheduled) for (const s of rt.scheduled) list.push({ ...s, accountId: rt.acct.id, account: rt.acct.name });
      else if (!rt.delayKnown || rt.delayMax > 0) unknown.push(rt.acct.id);
    }
    list.sort((a, b) => a.sendAt - b.sendAt);
    return { list, unknown };
  }

  /** Does a server hold mail for later, as far as is known? One that cannot be
   *  asked now counts, unless it held none when it last said. */
  mayHold(): boolean {
    for (const rt of this.#rt.values()) if (rt.scheduled ? rt.scheduled.length : (!rt.delayKnown || rt.delayMax > 0) && rt.lastHeld !== 0) return true;
    return false;
  }

  /** Whether any account can hold mail, or might (not asked yet). */
  canSchedule(): boolean {
    for (const rt of this.#rt.values()) if (!rt.delayKnown || rt.delayMax > 0 || rt.scheduled?.length) return true;
    return false;
  }

  /** Ask the server again what it holds (Send later's own refresh). */
  async refreshScheduled(accountId: string): Promise<void> {
    const rt = this.#rt.get(accountId);
    if (!rt) return;
    try {
      const { client } = await this.#client(accountId);
      await this.#askScheduled(rt, client);
    } catch { /* the next sync asks again */ }
  }

  /**
   * Cancel a held message: the server stops it and puts it back in the
   * account's Drafts (jmap.ts cancelScheduled()), then a sync shows it there.
   * Throws SendError: 'gone' when the server has already sent it.
   */
  async cancelScheduled(accountId: string, submissionId: string): Promise<void> {
    const { rt, client } = await this.#client(accountId);
    let asked = false;
    try {
      const { draftsId, sentId } = await this.#roles(rt, client);
      asked = true;
      await client.cancelScheduled({ submissionId, draftsId, sentId });
    } catch (e) {
      if (e instanceof SendError) throw e;
      if (e instanceof JmapError) {
        if (e.kind === 'method' && (e.type === 'cannotUnsend' || e.type === 'notFound')) {
          if (rt.scheduled) { rt.scheduled = rt.scheduled.filter((s) => s.id !== submissionId); this.#emit(); }
          void this.sync(accountId);
          throw new SendError('gone');
        }
        if (e.kind === 'auth') throw new SendError('auth');
        if (e.kind === 'method') throw new SendError('refused');
        if (e.kind === 'network' && !asked) throw new SendError(noAnswer());
      }
      if (!asked) throw new SendError('failed');
      // Asked, and no answer that says no: the server may have done it. What
      // it holds is not known either, until it is asked again.
      rt.scheduled = null;
      this.#emit();
      void this.sync(accountId);
      throw new SendError('maybe');
    }
    if (rt.scheduled) { rt.scheduled = rt.scheduled.filter((s) => s.id !== submissionId); this.#emit(); }
    void this.sync(accountId);
  }

  /** A client for an account this device is signed in to. Throws SendError. */
  async #client(accountId: string): Promise<{ rt: Rt; client: JmapClient }> {
    const rt = this.#rt.get(accountId);
    if (!rt?.acct.session) throw new SendError('signedout');
    let grant;
    try { grant = await this.#grants.get(accountId); } catch { grant = null; }
    if (!grant) throw new SendError('signedout');
    try {
      const jo: JmapOptions = { sessionUrl: rt.acct.session, token: grant.token, fetch: this.#fetch, allowHosts: allowedHosts(this.#store.doc.docId, accountId) };
      const session = await openSession(jo);
      rt.delayMax = session.delayedSendMax;
      rt.delayKnown = true;
      return { rt, client: new JmapClient(session, jo) };
    } catch (e) {
      if (e instanceof JmapError && e.kind === 'auth') throw new SendError('auth');
      if (e instanceof JmapError && e.kind === 'network') throw new SendError(noAnswer());
      throw new SendError('failed');
    }
  }

  /** The account's Drafts and Sent mailboxes. Throws SendError('mailboxes'). */
  async #roles(rt: Rt, client: JmapClient): Promise<{ draftsId: string; sentId: string }> {
    let boxes = rt.boxes;
    if (!boxes.some((b) => b.role === 'drafts') || !boxes.some((b) => b.role === 'sent')) boxes = (await client.mailboxes()).list;
    const draftsId = boxes.find((b) => b.role === 'drafts')?.id;
    const sentId = boxes.find((b) => b.role === 'sent')?.id;
    if (!draftsId || !sentId) throw new SendError('mailboxes');
    return { draftsId, sentId };
  }

  /** EmailSubmission/query for what the server holds. Only where it can hold
   *  mail at all; a failure other than the connection leaves it unknown. */
  async #askScheduled(rt: Rt, client: JmapClient): Promise<void> {
    if (!rt.canSubmit || rt.delayMax <= 0) { rt.scheduled = null; return; }
    try { rt.scheduled = await client.scheduled(); rt.lastHeld = rt.scheduled.length; } catch (e) {
      rt.scheduled = null;
      if (e instanceof JmapError && (e.kind === 'network' || e.kind === 'auth')) throw e;
    }
    this.#emit();
  }

  // ─────────────────────────────────────────────────────────── internals

  #emit(): void { for (const fn of this.#listeners) { try { fn(); } catch { /* a listener's own trouble */ } } }

  #set(rt: Rt, state: SyncState, reason: SyncReason = ''): void {
    let n = 0;
    for (const id of rt.mail.keys()) if (rt.raws.has(id)) n++;
    rt.status = { state, reason, at: Date.now(), messages: n };
    // what the server holds is shown only while it can be asked
    if (state === 'signedout' || state === 'offline' || (state === 'error' && reason === 'auth')) rt.scheduled = null;
    this.#emit();
  }

  /** Accounts in the document ↔ the engine's: add what is new, drop what went. */
  #reconcile(): void {
    const ids = new Set<string>();
    for (const a of this.accounts()) {
      if (!a.session) continue;
      ids.add(a.id);
      const have = this.#rt.get(a.id);
      if (have) { have.acct = a; continue; }
      const rt: Rt = {
        acct: a, cache: null, boxes: [], mail: new Map(), raws: new Map(),
        status: { state: 'signedout', reason: '', at: 0, messages: 0 }, running: null, again: false, loaded: false,
        canSubmit: false, ids: null, delayMax: 0, delayKnown: false, scheduled: null, lastHeld: null,
      };
      this.#rt.set(a.id, rt);
      void this.#boot(rt);
    }
    let gone = false;
    for (const id of [...this.#rt.keys()]) if (!ids.has(id)) { this.#rt.delete(id); gone = true; }
    if (gone) this.#project();
    this.#emit();
  }

  /** A new account in view: what the cache holds, then a sync if signed in. */
  async #boot(rt: Rt): Promise<void> {
    try { await this.#load(rt); } catch { /* an empty cache is still a cache */ }
    this.#project();
    let held = false;
    try { held = !!(await this.#grants.get(rt.acct.id)); } catch { held = false; }
    if (this.#rt.get(rt.acct.id) !== rt) return;
    if (held) void this.sync(rt.acct.id);
    else this.#set(rt, 'signedout');
  }

  async #openCache(rt: Rt): Promise<AccountCache> {
    if (!rt.cache) rt.cache = await openCache({ docId: this.#store.doc.docId, accountId: rt.acct.id, sealed: false });
    return rt.cache;
  }

  /** Mailboxes, messages and sources from the cache into memory. */
  async #load(rt: Rt): Promise<void> {
    const cache = await this.#openCache(rt);
    rt.boxes = (await cache.mailboxes()).map(toBox);
    const all = await cache.messages({});
    rt.mail = new Map(all.map((m) => [m.id, m]));
    for (const id of [...rt.raws.keys()]) if (!rt.mail.has(id)) rt.raws.delete(id);
    if (!rt.loaded) {
      for (const m of all) {
        if (rt.raws.has(m.id)) continue;
        const raw = await cache.source(m.id);
        if (raw !== null) rt.raws.set(m.id, raw);
      }
      rt.loaded = true;
    }
  }

  #states(): RemoteState[] {
    const out: RemoteState[] = [];
    for (const rt of this.#rt.values()) {
      const mail = [];
      for (const m of rt.mail.values()) {
        const raw = rt.raws.get(m.id);
        if (raw !== undefined) mail.push({ id: m.id, mailboxIds: m.mailboxIds, flags: m.flags, sum: m.sum, raw, receivedAt: m.receivedAt });
      }
      out.push({ accountId: rt.acct.id, boxes: rt.boxes, mail });
    }
    return out;
  }

  #project(): void {
    const states = this.#states();
    this.#store.project((doc) => project(doc, states));
  }

  async #run(rt: Rt): Promise<void> {
    const id = rt.acct.id;
    const live = () => this.#rt.get(id) === rt;
    let grant;
    try { grant = await this.#grants.get(id); } catch { grant = null; }
    if (!live()) return;
    if (!grant || !rt.acct.session) { this.#set(rt, 'signedout'); return; }
    if (offlineEnabled()) { if (!needsYou(rt)) this.#set(rt, 'offline', 'mode'); return; }
    this.#set(rt, 'syncing');
    try {
      const o: JmapOptions = { sessionUrl: rt.acct.session, token: grant.token, fetch: this.#fetch, allowHosts: allowedHosts(this.#store.doc.docId, id) };
      const session = await openSession(o);
      const client = new JmapClient(session, o);
      const cache = await this.#openCache(rt);
      rt.canSubmit = session.canSubmit;
      rt.delayMax = session.delayedSendMax;
      rt.delayKnown = true;
      if (session.canSubmit && rt.ids === null) {
        try { rt.ids = await client.identities(); } catch (e) {
          if (e instanceof JmapError && (e.kind === 'network' || e.kind === 'auth')) throw e;
          // otherwise asked again at the next sync; reading mail goes on
        }
      }

      // Mailboxes, in full.
      const mb = await client.mailboxes();
      if (!live()) return;
      const had = await cache.mailboxes();
      const now = new Set(mb.list.map((b) => b.id));
      const lost = had.filter((b) => !now.has(b.id)).map((b) => b.id);
      if (lost.length) await cache.removeMailboxes(lost);
      await cache.putMailboxes(mb.list, mb.state);

      // Messages: what changed, or the newest of each mailbox.
      let since = await cache.state('email');
      let full = !since;
      if (since) {
        try {
          for (let round = 0; round < CHANGE_ROUNDS; round++) {
            const ch = await client.messageChanges(since);
            if (ch.created.length || ch.updated.length) await cache.putMessages([...ch.created, ...ch.updated]);
            if (ch.destroyed.length) await cache.removeMessages(ch.destroyed);
            await cache.setState('email', ch.state);
            since = ch.state;
            if (!ch.more) break;
          }
        } catch (e) {
          if (e instanceof JmapError && e.kind === 'state') full = true; else throw e;
        }
      }
      if (full) {
        const seen = new Map<string, RemoteMessage>();
        let state = '';
        for (const b of mb.list) {
          let pos = 0;
          while (pos < this.#recent) {
            const pg = await client.page({ mailboxId: b.id, position: pos, limit: Math.min(PAGE, this.#recent - pos) });
            if (!state) state = pg.state;
            for (const m of pg.list) seen.set(m.id, m);
            pos += pg.list.length;
            if (!pg.list.length || pos >= pg.total) break;
          }
          if (!live()) return;
        }
        if (seen.size) await cache.putMessages([...seen.values()]);
        const stale = (await cache.messages({})).filter((m) => !seen.has(m.id)).map((m) => m.id);
        if (stale.length) await cache.removeMessages(stale);
        if (state) await cache.setState('email', state);
      }
      await this.#load(rt);
      rt.boxes = mb.list.map(toBox);
      this.#project();

      // Sources, a few at a time; the list fills in as they arrive.
      const need = [...rt.mail.values()].filter((m) => !rt.raws.has(m.id))
        .sort((a, b) => b.receivedAt - a.receivedAt);
      let next = 0, since_ = 0;
      const worker = async () => {
        while (next < need.length && live()) {
          const m = need[next++];
          const raw = await client.source(m.blobId);
          rt.raws.set(m.id, raw);
          try { await cache.putSource(m.id, raw); } catch (e) {
            if (!(e instanceof CacheError)) throw e;   // a full device keeps it in memory only
          }
          if (++since_ >= 25) { since_ = 0; this.#project(); }
        }
      };
      await Promise.all(Array.from({ length: SOURCES_AT_ONCE }, worker));
      if (!live()) return;
      await this.#askScheduled(rt, client);
      if (!live()) return;
      this.#project();
      // the switch may go on after the last answer, with nothing left to cut
      if (offlineEnabled()) this.#set(rt, 'offline', 'mode'); else this.#set(rt, 'connected');
    } catch (e) {
      if (!live()) return;
      this.#project();
      const r = reasonOf(e);
      this.#set(rt, r.state, r.reason);
    }
  }
}
