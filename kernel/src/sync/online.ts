// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento-sync online transport — E2EE WebSocket to the blind relay
// (server/sync-worker). Every session frame is AES-GCM encrypted with the
// room key from doc.collab.key; the relay sees ciphertext, fan-out routing,
// and nothing else. Auth is possession-proof: ?tok= is a hash of the key.
//
// Reconnects with backoff; frames queue while disconnected; op frames are
// persisted server-side (envelope {p:1}) and replayed to joiners from their
// last acked seq, with client-produced encrypted snapshots capping replay
// length. See docs/collab-design.md.

import type { CollabCreds as DocCreds, Op, SyncStateJSON } from './crdt.ts'
import { isOp, RELAY_FRAME } from './crdt.ts'
import type { Frame, HostStore, RefusalCode, SyncDoc, SyncSession, Transport } from './session.ts'
import { lsDel, lsGet, lsJson, lsSet } from '../storage.ts'
import { docStore, getJSON, setJSON } from '../docstore.ts'
import { carryThroughRotation } from '../docfields.ts'
import { offlineEnabled } from '../update.ts'
// Every request in the app goes through the one chokepoint (kernel/src/net.ts)
// so the offline switch cannot be forgotten — see GHSA-5c3x-xqp6-g94r.
import { netWebSocket, onOfflineSwitch, SandboxedError, sharedStorageOrigin } from '../net.ts'
import { appConfig } from '../app.ts'
import { b64u } from './blobs.ts'
import { roomIdOf } from './keyproof.ts'

/** the app's store, structurally — see session.ts HostStore */
type Store = HostStore

export const DEFAULT_SYNC_HOST = 'wss://sync.bento.page'
const SNAP_EVERY = 200 // ops between encrypted snapshot uploads


export function mintRoomKey(): string {
  const bytes = new Uint8Array(32)
  crypto.getRandomValues(bytes)
  return b64u.enc(bytes)
}

const EC = { name: 'ECDSA', namedCurve: 'P-256' } as const
const SIGN_ALG = { name: 'ECDSA', hash: 'SHA-256' } as const

/** Import a writer private key (PKCS#8, base64url) for signing op frames. */
export async function importSignKey(privB64: string): Promise<CryptoKey> {
  return crypto.subtle.importKey('pkcs8', b64u.dec(privB64) as BufferSource, EC, false, ['sign'])
}

/** ECDSA-P256/SHA-256 signature over `${i}.${d}`, base64url. */
export async function signFrame(key: CryptoKey, i: string, d: string): Promise<string> {
  const sig = await crypto.subtle.sign(SIGN_ALG, key, new TextEncoder().encode(`${i}.${d}`))
  return b64u.enc(new Uint8Array(sig))
}

/** Sign an arbitrary string with an already-imported signing key. */
export async function signWith(key: CryptoKey, text: string): Promise<string> {
  const sig = await crypto.subtle.sign(SIGN_ALG, key, new TextEncoder().encode(text))
  return b64u.enc(new Uint8Array(sig))
}

/** Sign an arbitrary string with a b64url PKCS#8 private key (cert chains). */
export async function signText(privB64: string, text: string): Promise<string> {
  return signWith(await importSignKey(privB64), text)
}

async function mintKeypair(): Promise<{ pub: string; priv: string }> {
  const kp = (await crypto.subtle.generateKey(EC, true, ['sign', 'verify'])) as CryptoKeyPair
  return {
    pub: b64u.enc(new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey))),
    priv: b64u.enc(new Uint8Array(await crypto.subtle.exportKey('pkcs8', kp.privateKey))),
  }
}

export type CollabInvite = { pub: string; priv: string; role: 'writer' | 'commenter' | 'audience'; exp?: number; sig: string }

/** Owner-signed invite: a delegation keypair whose private half rides in the
 *  shared copy. Chain: owner signs `inv.${pub}.${role}.${exp||0}`; a joining
 *  device later signs its own pubkey with the invite key (`dlg.${memberPub}`).
 *  The relay verifies both signatures and never sees private material — so a
 *  blind relay still cannot certify its own key. */
export async function mintInvite(ownerPrivB64: string, role: 'writer' | 'commenter' | 'audience' = 'writer', exp = 0): Promise<CollabInvite> {
  const kp = await mintKeypair()
  const sig = await signText(ownerPrivB64, `inv.${kp.pub}.${role}.${exp}`)
  return { pub: kp.pub, priv: kp.priv, role, ...(exp ? { exp } : {}), sig }
}

/** Member identities this page has resolved AND the store holds, by docId (one
 *  host round trip per document per page, not one per connect). */
const memberCache = new Map<string, { pub: string; priv: string }>()
/** Identities the host has not yet stored (it refused, or did not answer in
 *  time): used for this page, offered to the host again on the next call. */
const unstored = new Map<string, { pub: string; priv: string }>()

/** This device's member pubkey for a doc, as resolved in this page. The
 *  presence beat reads it synchronously. */
export function cachedMemberPub(docId: string): string | undefined {
  return (memberCache.get(docId) ?? unstored.get(docId))?.pub
}

/** The same identity with its private half, for signing presence key proofs. */
export function cachedMemberIdentity(docId: string): { pub: string; priv: string } | undefined {
  return memberCache.get(docId) ?? unstored.get(docId)
}

/** This device's member identity for a doc — minted once, NEVER in the file
 *  (the file travels; a device key must not).
 *
 *  Under a host with a per-document store (docstore.ts), the PRIVATE key lives
 *  there, out of the storage origin every local file shares. localStorage keeps
 *  only the PUBLIC key under the same name, because the apps' People views read
 *  `bento-member-<docId>`.pub to recognise this device — and a pubkey is public
 *  anyway. The first time, a full key this browser already holds is ADOPTED
 *  (the device keeps its People entry) and its private half removed from that
 *  origin.
 *
 *  While that host is present NOTHING falls back to the shared origin:
 *  - a READ the host can't answer THROWS — it neither mints a key (that would
 *    change this device's identity) nor writes one; the caller retries;
 *  - a WRITE the host refuses or doesn't answer keeps the identity for this
 *    page and offers it to the host again on the next call; the private key is
 *    never written to localStorage.
 *  Without such a host, the whole key lives in localStorage as before. */
export async function deviceIdentity(docId: string): Promise<{ pub: string; priv: string }> {
  const hit = memberCache.get(docId)
  if (hit) return hit
  const k = `bento-member-${docId}`
  /** a FULL identity from localStorage — a pub-only mirror is not one */
  const saved = (): { pub: string; priv: string } | null => {
    try {
      const s = lsGet(k)
      const v = s ? JSON.parse(s) as { pub?: string; priv?: string } : null
      return v?.pub && v.priv ? { pub: v.pub, priv: v.priv } : null
    } catch { return null }
  }
  const ds = docStore()
  if (ds) {
    const kept = unstored.get(docId)
    let held: { docId?: string; pub?: string; priv?: string } | null
    try {
      held = await getJSON(ds, 'memberkey')
    } catch (e) {
      // can't read the host: an identity already in use this page carries on;
      // otherwise fail this attempt — never mint or write while blind
      if (kept) return kept
      throw e
    }
    // the entry is per FILE, so check it is this document's before using it
    if (held?.docId === docId && held.pub && held.priv) {
      const id = { pub: held.pub, priv: held.priv }
      unstored.delete(docId)
      memberCache.set(docId, id)
      lsSet(k, JSON.stringify({ pub: id.pub }))
      return id
    }
    const id = kept ?? saved() ?? await mintKeypair()
    if (await setJSON(ds, 'memberkey', { docId, pub: id.pub, priv: id.priv }) === 'stored') {
      unstored.delete(docId)
      memberCache.set(docId, id)
      lsSet(k, JSON.stringify({ pub: id.pub })) // the private half leaves this origin
      return id
    }
    unstored.set(docId, id) // this page only; the host is offered it again next time
    return id
  }
  const prior = saved()
  if (prior) { memberCache.set(docId, prior); return prior }
  const id = await mintKeypair()
  lsSet(k, JSON.stringify(id))
  memberCache.set(docId, id)
  return id
}

/** Auth material for the relay connection. Exactly one shape applies:
 *  direct (owner or legacy shared-writer key) or chain (member via invite). */
export type AuthSpec =
  | { kind: 'direct'; pub: string; priv?: string }
  | { kind: 'chain'; owner: string; invite: CollabInvite; docId: string }

export type CollabCreds = {
  room: string
  key: string
  on: boolean
  /** false until someone shares the document (crdt.ts CollabCreds) */
  shared?: false
  v: number
  owner: string
  ownerPriv: string
  role: 'writer'
}

/**
 * Fresh collaboration credentials, minted at DOCUMENT CREATION and switched OFF
 * (on:false, shared:false): no file joins a room until somebody shares the
 * document (startSharing), and saving it is not sharing it. Copies saved before
 * that stay off; copies saved after it join. "Stop sharing" in the Live popover
 * turns this file off again; Offline mode hard-blocks regardless. Files minted
 * before 2026-12 were born switched on, and go on joining.
 *
 * Signed-writes scheme (v0.9.18+): the room id is the COMMITMENT to a fresh
 * ECDSA writer pubkey — `w` + base64url(SHA-256(writerPubRaw)) — so the relay
 * can pin the writer key trustlessly (a viewer holds the room id but can't
 * substitute their own key). `key` is the separate symmetric READ capability.
 * Async because keypair generation is. See docs/collab-design.md.
 */
export async function mintCollab(): Promise<CollabCreds> {
  // v2 (fine-grained): the room id commits to the OWNER's pubkey. The creator's
  // copy holds ownerPriv; shared copies carry owner-signed INVITES instead, and
  // each joining device mints its own member key (see mintInvite/deviceIdentity).
  const kp = await mintKeypair()
  const commit = new Uint8Array(await crypto.subtle.digest('SHA-256', b64u.dec(kp.pub) as BufferSource))
  return {
    room: `${syncHost()}/d/w${b64u.enc(commit)}`,
    key: mintRoomKey(),
    // Off until somebody shares it (startSharing): saving is not sharing. Every
    // shipped client reads `on: false` as "do not join".
    on: false,
    shared: false,
    v: 2,
    owner: kp.pub,
    ownerPriv: kp.priv,
    role: 'writer',
  }
}

/**
 * A document gets its keys when it is first shared. It is created with some, switched off,
 * as every shipped version makes a document without any one that joins; they never open a
 * room. The first share replaces them (startSharing), and a copy made before that is a
 * document of its own.
 *
 * The other tabs of this browser, and a file here that was not saved since, still hold the
 * first ones. They find the new ones in a record that only a holder of the first can open:
 * it goes to the tabs with the choice (session.chose), and stays in this browser.
 */
export interface SealedKeys { room: string; i: string; d: string }
export interface NextKeys { creds: CollabCreds; sealed: SealedKeys }
const keptAs = (room: string) => `bento-share-${roomIdOf(room) ?? ''}`
const sealKey = (old: DocCreds) => crypto.subtle.importKey('raw', b64u.dec(old.key) as BufferSource, 'AES-GCM', false, ['encrypt', 'decrypt'])

/** Rooms whose access was reset, as this page did it or heard of it: a browser may store nothing. */
const resets = new Set<string>()
/** Access to this room was reset from this browser: nothing leads there any more. */
export const wasReset = (room: string) => resets.has(keptAs(room)) || lsJson<{ reset?: true } | null>(keptAs(room), null)?.reset === true
export const noteReset = (room: string) => { if (roomIdOf(room)) resets.add(keptAs(room)) }

/** Is this a copy that speaks for the document itself: its owner's, or one from before there
 *  were owners? (Not an invited one, a view-only one or an audience's.) */
export const ownCopy = (c: DocCreds) => c.role !== 'reader' && c.role !== 'audience' && (!!c.ownerPriv || !c.invite)
/** Does this copy still have the keys from before access was reset in this browser? It stays off,
 *  whoever it was made for: beside the document's new file it would hand on what is written there. */
export const hasOldKeys = (c: DocCreds | undefined): boolean => !!c?.room && wasReset(c.room)

export const keepKeys = (sealed: SealedKeys) => lsSet(keptAs(sealed.room), JSON.stringify(sealed))

/** The keys this browser already shares this document with, if it was shared from here. */
export async function keptKeys(old: DocCreds): Promise<NextKeys | null> {
  const sealed = lsJson<SealedKeys | null>(keptAs(old.room), null)
  const creds = sealed && await openKeys(old, sealed)
  return creds && !wasReset(creds.room) ? { creds, sealed } : null
}

/** The keys this document is shared with from now on, the same in every tab. Null when it
 *  keeps those it has: it was shared before, or this copy is not its owner's. */
export async function nextKeys(old: DocCreds | undefined): Promise<NextKeys | null> {
  if (!old || old.on !== false || old.shared !== false || old.v !== 2 || !old.ownerPriv) return null
  const had = await keptKeys(old)
  if (had) return had
  const { shared: _shared, ...creds } = await mintCollab(), iv = crypto.getRandomValues(new Uint8Array(12))
  const enc = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await sealKey(old), new TextEncoder().encode(JSON.stringify(creds)))
  const other = await keptKeys(old) // another tab may have been quicker
  if (other) return other
  const sealed = { room: old.room, i: b64u.enc(iv), d: b64u.enc(new Uint8Array(enc)) }
  keepKeys(sealed)
  return { creds, sealed }
}

/** Open such a record with the keys it replaces. Null: it is not for them, or not whole. */
export async function openKeys(old: DocCreds, s: unknown): Promise<CollabCreds | null> {
  const { room: was, i, d } = (s ?? {}) as Partial<SealedKeys>
  if (was !== old.room || typeof i !== 'string' || typeof d !== 'string') return null
  try {
    const text = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64u.dec(i) as BufferSource }, await sealKey(old), b64u.dec(d) as BufferSource)
    const { room, key, owner, ownerPriv } = JSON.parse(new TextDecoder().decode(text)) as CollabCreds
    // a room is its owner's: any other pair would open nothing
    const commit = b64u.enc(new Uint8Array(await crypto.subtle.digest('SHA-256', b64u.dec(owner!) as BufferSource)))
    if (roomIdOf(room) !== `w${commit}` || typeof key !== 'string' || typeof ownerPriv !== 'string') return null
    return { room, key, on: false, v: 2, owner, ownerPriv, role: 'writer' }
  } catch { return null }
}

/** `old` with other keys, and with what a document keeps through that (docfields.ts). */
export const withKeys = (old: DocCreds, creds: DocCreds): DocCreds => carryThroughRotation({ ...creds }, old)

/** The relay host: the localStorage dev override (e.g. ws://localhost:8787),
 *  else the host the app configured (a fork running its own relay), else the
 *  platform default. Rigs that never call configureApp() get the default.
 *
 *  A file's collab capability is complete only WITHIN the publisher that
 *  minted it. `CollabCreds` carries the room and the key and no host, which
 *  was total while every build had one relay; with per-publisher relays, the
 *  same file opened in another publisher's build joins that publisher's
 *  relay, where the room id is a valid commitment and is simply created
 *  fresh. Both sides are live, on two relays, and never meet — a silent
 *  split, not a leak (the relay is blind and the payloads are E2EE). This is
 *  accepted and consistent with the update channel refusing another
 *  publisher's manifests: a fork is its own trust domain. Cross-publisher
 *  collaboration would need the host stamped into `collab` — an additive
 *  format change, and its own serialized kernel PR. */
export function syncHost(): string {
  let configured: string | undefined
  try { configured = appConfig().syncHost } catch { /* not configured: platform default */ }
  try {
    // The localStorage dev override is honoured only from a real, isolated
    // origin: on file:// (shared storage) a malicious local deck could plant it
    // and steer this deck's collab at a hostile relay.
    const devOverride = sharedStorageOrigin() ? '' : lsGet('bento-sync-url')
    return devOverride || configured || DEFAULT_SYNC_HOST
  } catch {
    return configured || DEFAULT_SYNC_HOST
  }
}

/** How long a page that may store nothing waits for what the other tabs say, before it connects. */
const TABS_ANSWER_MS = 300
const stores = () => {
  const k = 'bento-share-?', can = lsSet(k, '?'.repeat(80)) // (longer than the note of a reset)
  lsDel(k)
  return can
}

export type OnlineStatus = 'connecting' | 'open' | 'closed'

/** A frame written to (or parked for) the relay. `ops` is set for persisted op
 *  batches — the only frames the relay acks, and the only ones whose refusal
 *  has to reach the session (an unsendable op must leave the resend log). */
type Outbound = { id: string; text: string; ops: Op[] | null; bytes: number; tries: number; snap?: boolean
  /** the snapshot this edit frame was sent behind */
  behind?: string
  /** all that was sent on this connection, up to and with this frame */
  sentAt?: number }

let frameSeq = 0
/** Short opaque per-frame id. Emitted FIRST in the envelope so the relay can
 *  recover it with a bounded regex from an OVERSIZE frame — one it refuses
 *  before parsing, since parsing an attacker-sized string is a CPU abuse
 *  vector. Relay contract: docs/relay-design.md. */
const nextFrameId = (): string => `f${(++frameSeq).toString(36)}${Math.random().toString(36).slice(2, 6)}`

/** `{ctl:'refused'}` from the relay. Modern relays echo our frame id (`k`),
 *  which is exact; older ones don't, and then the sizes are the only evidence
 *  of WHICH frame it names (see matchRefused). */
type RefusedEnv = {
  code?: string
  /** our frame id, echoed back — authoritative when present */
  k?: string
  /** too-large: the relay's ceiling and the frame length it measured */
  max?: number
  got?: number
  /** storage-failed: i.length + d.length of the frame it tried to store */
  bytes?: number
  /** rate-limited: how long until the socket's byte window rolls over */
  retryInMs?: number
}

/** How long the relay keeps a show whose presenter is gone (GRACE_MS there). */
const SHOW_GRACE_MS = 60_000

export class OnlineTransport implements Transport {
  readonly kind = 'online'
  status: OnlineStatus = 'connecting'
  onStatus: ((s: OnlineStatus) => void) | null = null
  private ws: WebSocket | null = null
  private key: CryptoKey | null = null
  /** writer signing key — null for readers (they can decrypt but not author). */
  private signKey: CryptoKey | null = null
  private queue: Outbound[] = []
  /** persisted frames written but not yet acked. The relay handles one
   *  socket's frames in order and acks every stored one, so the head of this
   *  list is the frame a `refused` reply is talking about. Purely a
   *  correlation window — delivery is still guaranteed by the log + `need`. */
  private awaitingAck: Outbound[] = []
  /** rate-limit backoff deadline: sending into a refusing relay only burns the
   *  next window too, so frames park until it passes */
  private paused = false
  private pauseTimer: ReturnType<typeof setTimeout> | null = null
  private lastLimitNotice = 0
  /** Edits waiting to go out, in order, once each. They go as ONE frame at a
   *  time: the next goes only when this one is acked, so an ack can only mean this
   *  frame, and edits made meanwhile share the next frame. The session's log holds
   *  every one of them, so nothing here is the only copy. */
  private edits = new Map<string, Op>()
  private building = false
  private nextEditAt = 0
  private editTimer: ReturnType<typeof setTimeout> | null = null
  private ackTimer: ReturnType<typeof setTimeout> | null = null
  private stalls = 0
  /** The final text of an edit frame, encrypted and signed. One edit larger than
   *  this goes on its own. The relay takes 1,900,000; a smaller frame also gets
   *  through a slow connection between two keepalives. */
  static EDIT_FRAME = 500_000
  /** The relay takes 200 frames (it drops the rest without a reply) and 8 MiB per
   *  10 s from one connection, and presence counts too. This leaves it a third. */
  static EDIT_GAP_MS = 75
  static EDIT_BYTES_PER_MS = 600
  /** How long an ack may take, plus a millisecond for each 20 characters. */
  static ACK_WAIT_MS = 20_000
  /** Reconnects in a row for a missing ack. After that the edits stay in the log
   *  for the next reconnect. */
  static MAX_STALLS = 3
  private static readonly MAX_RETRIES = 4
  private closed = false
  private backoff = 800
  private url = ''
  // heartbeat: ping the relay (which auto-responds "pong" without waking the DO)
  // so idle connections stay alive; if a pong doesn't come back before the next
  // tick, treat the socket as dead and reconnect instead of waiting for a TCP
  // timeout that can take minutes.
  private pingTimer: ReturnType<typeof setInterval> | null = null
  private awaitingPong = false
  private static readonly PING_MS = 25_000
  /** the key THIS socket signs with (owner / legacy writer / device) — used to
   *  recognise our own revocation and to attribute presence */
  myPub: string | null = null
  /**
   * Replay bookmark — MEMORY ONLY, deliberately: it is valid only alongside
   * the in-memory CRDT state it was earned with. A fresh join replays from
   * the room's snapshot (or 0); reconnects of THIS session resume from here.
   */
  private seq = 0

  constructor(
    room: string,
    private keyB64: string,
    docId: string,
    private onFrame: (f: Frame) => void,
    private hooks: {
      onSnap: (doc: SyncDoc, state: SyncStateJSON, q?: number) => void
      getSnapshot: () => { doc: SyncDoc; state: SyncStateJSON }
      /** edits that no snapshot of ours has, as they still wait for their place */
      getWaiting: () => Op[]
      onOpen: () => void
      /** replay done: (actor,seq) pairs the room holds; return true to upload a snapshot,
       *  'store' when the room lacks something only a snapshot can bring it */
      onReady: (seen: Set<string>, seq: number) => boolean | 'store'
      /** our snapshot of this state reached the relay; null: it refused it after all */
      onSnapStored?: (state: SyncStateJSON | null, code?: string, q?: number) => void
      /** the relay refused a frame; `ops` are the ones it will never accept
       *  (null when the refusal couldn't be pinned to a frame we sent). `opts.snapshot`
       *  = the refused frame was a whole-deck snapshot (no op of ours matched it). */
      onRefused?: (code: RefusalCode, ops: Op[] | null, opts?: { snapshot?: boolean }) => void
      // ——— broadcast reception (audience side, and the presenter's own
      // checkpoint/count signals). All optional: a session with no show wires
      // none of them and nothing below fires. ———
      /** an aud op batch (audience): apply through the reader path */
      onShowOps?: (ops: Op[], view?: Op[]) => void
      /** an aud snapshot (audience): the whole show document under Ke */
      onShowSnap?: (doc: SyncDoc, state: SyncStateJSON) => void
      /** a control verb (audience): nav/black/laser with its decrypted payload */
      onShowVerb?: (kind: 'nav' | 'black' | 'laser', payload: unknown) => void
      /** the relay asks the presenter to checkpoint (soft cap or show-full) */
      onShowCheckpoint?: () => void
      /** coarse audience count, to the presenter */
      onShowCount?: (n: number) => void
      /** an audience socket was closed by the relay (4001 end/grace, 4002
       *  not-live, 4003 show-full, 1008 revoked) */
      onShowClosed?: (code: number) => void
      /** the connection there was is gone (the transport tries again by itself); the
       *  relay was last heard at `heard` */
      onLost?: (heard: number) => void
      /** a key was revoked in this room (the relay's note, or our own revoke) */
      onRevoked?: (pub: string) => void
      /** access to this room was reset in this browser: no connection was tried */
      onOldKeys?: () => void
    },
    private auth?: AuthSpec,
  ) {
    globalThis.addEventListener?.('online', this.onNet)
    this.docId = docId
    this.writeReadyP = new Promise<void>((r) => { this.resolveWriteReady = r })
    // Known before init's async work: an audience socket is a chain whose
    // invite the owner signed with role 'audience'. Set here so startShow and
    // the send guards see it immediately.
    this.audienceMode = auth?.kind === 'chain' && auth.invite.role === 'audience'
    this.init(room)
  }

  private docId = ''
  /** was there ever a connection? */
  begun = false

  /** (actor,seq) pairs seen in the current connection's replay */
  private replaySeen = new Set<string>()

  /** Credentials the blob layer needs: the relay origin, the room name, the
   *  possession-proof token, and the raw room key it encrypts blobs with.
   *  Null until init() has derived the token. */
  blobCreds(): { base: string; room: string; tok: string; rawKey: Uint8Array } | null {
    if (!this.roomName || !this.tokValue) return null
    // The write ticket (relay: Room.writeTicket) when this socket earned one,
    // else the read token. Uploads authorized by the token alone let any
    // read-only copy fill the room's blob quota, so the relay hands writers a
    // separate credential over the certified socket; reads accept either.
    return {
      base: this.originValue,
      room: this.roomName,
      tok: this.writeTicket || this.tokValue,
      rawKey: b64u.dec(this.keyB64),
    }
  }
  /** True once this socket can upload: it holds the write ticket, or the relay
   *  finished `ready` without offering one (an older relay, or a reader — either
   *  way the room token is what uploads take there). Callers that PUT before this
   *  resolves would send the token into a ticket-latched room and 403. */
  writeReady(): Promise<void> {
    return this.writeReadyP
  }
  private writeReadyP: Promise<void>
  private resolveWriteReady: () => void = () => {}
  /** THIS connection is proven (writeReady stays true once a first one was) */
  private canShow = false
  private showWaits: Array<(ok: boolean) => void> = []
  /** Resolves true once the connection there is NOW, or the next one, may carry a
   *  show; false when this transport is closed for good. No limit of its own. */
  showReady(): Promise<boolean> {
    if (this.closed) return Promise.resolve(false)
    if (this.canShow && this.ws?.readyState === WebSocket.OPEN) return Promise.resolve(true) // closing counts as gone
    return new Promise((r) => { this.showWaits.push(r) })
  }
  private settleShowWaits(ok: boolean) {
    this.canShow = ok
    if (!ok || !this.lostAt) return void this.showWaits.splice(0).forEach((r) => r(ok))
    // Away too long, the relay has ended the show: an `end` now could only hit
    // someone else's. Otherwise one that could not be sent goes out, unless a new
    // show is starting (setShowKey).
    if (Date.now() - this.lostAt >= SHOW_GRACE_MS) this.onAir = false
    else if (this.endOwed) void this.sendVerb('end')
    this.lostAt = 0
    this.endOwed = false
    for (const r of this.showWaits.splice(0)) r(ok)
  }
  /** THIS connection's possession proof, while it is outstanding. A writer in
   *  a signed room sends snapshots and op batches only once its key is proven,
   *  so both wait on this. Opened when the socket opens; settles on `wt`
   *  (proven), on a `ready` without a challenge (an older relay), on a failed
   *  signature, on a dropped socket, or after PROOF_WAIT_MS. Op batches parked
   *  meanwhile go out, in order, when it settles. */
  private proofP: Promise<void> | null = null
  private settleProof: () => void = () => {}
  private roomName = ''
  private tokValue = ''
  private originValue = ''
  /** relay-issued blob write ticket; null until a PROVEN socket is handed one */
  private writeTicket: string | null = null
  /** `w`-room: the relay verifies writer signatures, so its stamps mean
   *  something and unstamped content-bearing frames can be refused. Legacy
   *  `r` rooms sign nothing — gating there would drop every legitimate frame. */
  private signedRoom = false
  /** An audience socket: connects on the audience path (ivr=audience) and is
   *  RECEIVE-ONLY — it sends no protocol frame, only the transport keepalive.
   *  The relay drops anything else it sent, but a client that does not send it
   *  in the first place cannot leak presence or an op it should not have. */
  private audienceMode = false
  /** True when this transport is an audience socket — receive-only. The session
   *  refuses startShow on it, and every show sender below no-ops. */
  get audience(): boolean { return this.audienceMode }

  private async init(room: string) {
    const raw = b64u.dec(this.keyB64)
    this.key = await crypto.subtle.importKey('raw', raw as BufferSource, 'AES-GCM', false, [
      'encrypt',
      'decrypt',
    ])
    const tokDigest = new Uint8Array(await crypto.subtle.digest('SHA-256', raw as BufferSource))
    const tok = b64u.enc(tokDigest.slice(0, 18))
    // Blob endpoints live on the same origin as the socket and use the same
    // room + token, so derive them here rather than duplicating the rule.
    try {
      const u = new URL(room.replace(/^ws/, 'http'))
      this.originValue = u.origin
      this.roomName = u.pathname.replace(/^\/d\//, '')
      this.tokValue = tok
      this.signedRoom = this.roomName[0] === 'w'
    } catch { /* malformed room url — blobs simply stay unavailable */ }
    // Writers sign op frames; readers omit auth and the relay drops their
    // writes. Two writer shapes: DIRECT (the presented `w` key hash-matches the
    // room commitment — the owner, or a legacy shared-writer copy) and CHAIN
    // (a member: `w` = this device's key, plus the owner-signed invite and the
    // invite-signed delegation of the device key — verified by the relay).
    const a = this.auth
    if (a?.kind === 'direct') {
      if (a.priv) { try { this.signKey = await importSignKey(a.priv) } catch { this.signKey = null } }
      this.myPub = a.pub
      // bt=1: we understand the blob write ticket. The relay only starts
      // REQUIRING it for uploads once a PROVEN writer has said so, which is
      // what lets the relay ship ahead of clients without 403ing their asset
      // offload. Sent by every writer shape; honoured only after `prove`.
      this.url = `${room}?tok=${tok}&bt=1&w=${a.pub}`
    } else if (a?.kind === 'chain') {
      // Under a host with per-document storage, this device's key can't be
      // READ while the host is busy, and deviceIdentity then fails rather than
      // invent a new key (that would change this device's identity). Wait and
      // retry; init is not awaited, so a throw here would leave the socket
      // never connecting. Without such a host this never fails.
      let id: { pub: string; priv: string } | null = null
      for (let wait = 2000; !id; wait = Math.min(wait * 2, 30_000)) {
        if (this.closed) return
        try { id = await deviceIdentity(this.docId) } catch { await new Promise((r) => setTimeout(r, wait)) }
      }
      try { this.signKey = await importSignKey(id.priv) } catch { this.signKey = null }
      this.myPub = id.pub
      const iv = a.invite
      const dg = await signText(iv.priv, `dlg.${id.pub}`)
      // An audience member connects on the audience path: ivr=audience (which
      // the owner signed into the invite), no bt (it never proves, never gets a
      // ticket), and receive-only. audienceMode was set in the constructor.
      const bt = this.audienceMode ? '' : '&bt=1'
      this.url = `${room}?tok=${tok}${bt}&w=${id.pub}&o=${a.owner}` +
        `&ivp=${iv.pub}&ivr=${iv.role}&ive=${iv.exp ?? 0}&ivs=${iv.sig}&dg=${dg}`
    } else {
      this.url = `${room}?tok=${tok}`
    }
    // Was access reset? Where the browser stores nothing, only the page that did it knows, and
    // it answers this one's hello.
    if (!this.audienceMode && !stores()) await new Promise((r) => setTimeout(r, TABS_ANSWER_MS))
    if (!this.ws) this.connect() // (offline mode switched off meanwhile connects, too)
  }

  private lastSeq(): number {
    return this.seq
  }

  private saveSeq(q: number) {
    if (q > this.seq) this.seq = q
  }

  private setStatus(s: OnlineStatus) {
    this.status = s
    if (this.closed) this.settleShowWaits(false)
    this.onStatus?.(s)
  }

  private retryTimer: ReturnType<typeof setTimeout> | null = null
  /** ends this connection now, as a lost one; null while there is none */
  private hangUp: (() => void) | null = null
  /** Offline mode was switched, here or in another tab. On: hang up without waiting
   *  for the relay's answer, so that nobody is told they are live meanwhile. Off: this
   *  transport is there only while its document is shared, so it connects again. */
  private readonly unSwitch = onOfflineSwitch((offline) => {
    if (this.closed) return
    if (offline) { this.hangUp?.(); this.setStatus('closed') }
    else if (!this.ws && this.url) { this.backoff = 800; this.connect() }
  })
  /** The browser says the network is back: no need to sit out the pause before the next try, which may be 30 s. */
  private readonly onNet = (): void => { if (!this.closed && !this.ws && this.url) { this.backoff = 800; this.connect() } }
  private unhear(): void { this.unSwitch(); globalThis.removeEventListener?.('online', this.onNet) }

  private connect() {
    if (this.retryTimer) { clearTimeout(this.retryTimer); this.retryTimer = null }
    if (this.closed) return
    if (wasReset(this.url)) { this.closed = true; this.unhear(); this.setStatus('closed'); this.hooks.onOldKeys?.(); return }
    // not "connecting": nothing is, until the switch is off again
    if (offlineEnabled()) { if (this.status !== 'closed') this.setStatus('closed'); this.retry(); return }
    this.setStatus('connecting')
    let ws: WebSocket
    try {
      ws = netWebSocket(`${this.url}&since=${this.lastSeq()}`, { relay: true })
    } catch (e) {
      // A sandboxed embed (Teams/SharePoint preview) refuses every socket at
      // the net chokepoint, permanently and identically — retrying would only
      // flap 'connecting' forever. Treat it as TERMINAL, exactly as drop()
      // treats close codes 4001/1008: stop, schedule no reconnect. (The offline
      // switch is different — it can flip back off, so it stays retryable.)
      if (e instanceof SandboxedError) { this.closed = true; this.unhear(); this.setStatus('closed'); return }
      this.retry()
      return
    }
    this.ws = ws
    this.begun = true
    ws.onopen = () => {
      this.backoff = 800
      this.inReplay = true
      this.replaySeen = new Set()
      this.unproven = null
      this.sentSize = this.landedSize = 0
      this.wantStore = false // `ready` says so again
      // acks don't survive the socket: whatever was un-acked is unknowable now,
      // and a stale entry would mis-name a later refusal. Delivery of those ops
      // is the log's job anyway (session.onRelayReady re-sends what the room lacks).
      this.awaitingAck = []
      this.setStatus('open')
      if (this.signKey && this.signedRoom && !this.audienceMode) this.openProof()
      // Edits made while away go out together at `ready`, from the log. Waiting
      // presence is out of date, and enough of it would use up the frame limit.
      this.edits.clear()
      this.resent = null
      this.stopAckWait()
      this.queue = this.queue.filter((o) => o.snap)
      for (const out of this.queue.splice(0)) this.write(out)
      this.startHeartbeat(ws)
      this.hooks.onOpen()
    }
    ws.onmessage = (ev) => {
      const data = String(ev.data)
      this.hear()
      if (data === 'pong') { this.awaitingPong = false; return } // keepalive reply
      // In turn: a snapshot is the whole document, and an edit sent after it, being
      // smaller, can be decrypted before it. `ready` and the answers to what we sent
      // speak of what came before them, too.
      this.inbox = this.inbox.then(() => (this.closed || this.ws && this.ws !== ws ? undefined : this.onEnvelope(data))).catch(() => {})
    }
    const drop = (ev?: { code?: number; reason?: string }) => {
      if (this.ws !== ws) return
      this.stopHeartbeat()
      this.stopAckWait()
      this.ws = this.hangUp = null
      this.canShow = false
      // a proof that can no longer arrive; the waiting snapshot sees no socket
      this.settleProof()
      this.setStatus('closed')
      // Broadcast close codes carry meaning: the relay closed an audience
      // socket deliberately. 4001 end/grace and 1008 revoked are TERMINAL —
      // the show is over or access is gone, so do not reconnect into a wall;
      // 4002 not-live and 4003 show-full are transient (the presenter has not
      // gone live yet, or the show is momentarily full), so reconnect with
      // backoff — that IS the "waiting for the presenter" state.
      // A show the relay ended because its PRESENTER was away is not over for good:
      // the presenter goes live again on coming back. That is waiting, not the end.
      const code = this.audienceMode && ev?.code === 4001 && ev.reason === 'grace' ? 4002 : ev?.code
      this.lostAt ||= this.heard
      try { this.hooks.onLost?.(this.heard) } catch (err) { console.error('[bento-sync]', err) } // still reconnects
      if (code && code >= 4001 && code <= 4003 || code === 1008) this.hooks.onShowClosed?.(code!)
      if (code === 4001 || code === 1008) { this.closed = true; this.unhear(); this.settleShowWaits(false); return }
      this.retry()
    }
    ws.onclose = drop
    ws.onerror = () => drop()
    this.hangUp = () => { try { ws.close(1000, 'offline mode') } catch { /* already closing */ } drop() }
  }

  private startHeartbeat(ws: WebSocket) {
    this.stopHeartbeat()
    this.awaitingPong = false
    this.pingTimer = setInterval(() => {
      if (this.ws !== ws || ws.readyState !== WebSocket.OPEN) return
      if (this.awaitingPong) {
        // no pong since the last ping → the socket is dead (half-open); force a
        // close so onclose fires and we reconnect, rather than hanging silently.
        try { ws.close() } catch { /* already gone */ }
        return
      }
      this.awaitingPong = true
      try { ws.send('ping') } catch { /* send failed → onclose will handle it */ }
    }, OnlineTransport.PING_MS)
  }

  private stopHeartbeat() {
    if (this.pingTimer) { clearInterval(this.pingTimer); this.pingTimer = null }
    this.awaitingPong = false
  }

  private retry() {
    if (this.closed) return
    if (this.retryTimer) clearTimeout(this.retryTimer)
    this.retryTimer = setTimeout(() => this.connect(), this.backoff)
    this.backoff = Math.min(this.backoff * 1.8, 30000)
  }

  // --- refusals -------------------------------------------------------------

  /**
   * The relay refused a frame. Handling this is not optional politeness: when
   * the relay dropped oversize/over-quota frames SILENTLY, the sender got no
   * ack, the peer stayed behind, its `need`/vv catch-up asked for the very
   * same op, and the sender re-sent the identical doomed frame forever.
   *
   * 'rate-limited' is transient — back off and retry. 'too-large', 'room-full'
   * and 'storage-failed' go up to the session, which tells the user. Only
   * 'too-large' is permanent for the edit: the session forgets those ops so the
   * loop cannot restart (a frame of several edits is first sent again, smaller).
   * A full room or failed storage is not the edit's fault: the session keeps
   * the ops in its log, and the next reconnect sends them again.
   */
  private handleRefusal(env: RefusedEnv) {
    // An older relay does not name the frame. Then it may have been the snapshot, which is
    // sent once more; too large is only one that is no edit.
    if (this.unproven && (env.k ? env.k === this.unproven.id : (env.code as string) !== 'show-full' && (env.code !== 'too-large' || !this.matchRefused(env)))) this.notStored(env.code ?? '')
    // A refused fork snapshot is not dropped: its contributions live only in
    // this replica's doc values and registers, so live peers would otherwise
    // not get them until a reload. Send it again later.
    const fork = env.k ? this.forkSent.get(env.k) : undefined
    if (fork) {
      this.forkSent.delete(env.k!)
      this.retryFork(fork, env.code ?? '')
      if (env.code !== 'rate-limited' && env.code !== 'too-large') return
    }
    if (env.code === 'rate-limited') {
      this.throttle(typeof env.retryInMs === 'number' ? env.retryInMs : 10_000, env.k)
      return
    }
    // Not in RefusalCode on purpose: it never reaches SyncNotice (nothing was
    // lost, so there is nothing to tell the user), and widening the exported
    // union would make every app's notice switch non-exhaustive for a code it
    // will never see.
    // The show's edits are past what the relay keeps for those who join later: it
    // takes no more, and nobody in, until it has a new snapshot.
    if ((env.code as string) === 'show-full') { this.hooks.onShowCheckpoint?.(); return }
    if ((env.code as string) === 'snap-ahead') {
      // We uploaded a snapshot claiming to cover a seq the room has not reached.
      // The relay refused it rather than prune ops it still needs — nothing was
      // lost, the op log is intact, and the next snapshot cadence will retry
      // with a `q` the room agrees with. Loud, because it means this copy's
      // sequence counter drifted ahead of the room, which is a bug to find.
      console.warn('[bento-sync] relay refused a snapshot ahead of the room’s seq — nothing lost', env)
      return
    }
    if (env.code !== 'too-large' && env.code !== 'storage-failed' && env.code !== 'room-full') {
      // a code from a newer relay: no recovery we can invent is better than
      // leaving the op in the log, where `need` will retry it honestly
      console.warn('[bento-sync] relay refused a frame:', env.code)
      return
    }
    const culprit = this.matchRefused(env)
    if (culprit) {
      this.awaitingAck = this.awaitingAck.filter((o) => o !== culprit)
      this.stopAckWait()
      if (!culprit.ops!.length) { // only a number was wanted: without one, then, as a full room still takes a snapshot
        if (this.unproven) this.proven(culprit) // an answer like any other
        else if (this.wantStore) void this.uploadSnapshot(this.seq, false, false)
        this.wantStore = false
        return
      }
      if (env.code === 'too-large' && culprit.ops!.length > 1) {
        // a relay with a smaller limit: smaller frames from now on, these edits first
        this.frameMax = Math.min(this.frameMax, culprit.text.length) >> 1
        this.edits = new Map([...culprit.ops!.map((o) => [`${o.a}:${o.s}`, o] as const), ...this.edits])
        this.pump()
        return
      }
      this.stored(culprit) // not kept: the snapshot makes room, and the next one sends them again
      this.pump()
    }
    console.warn(`[bento-sync] relay refused a frame (${env.code})`, env)
    // No matched op for a whole-frame refusal = the frame was a snapshot (ops
    // are tracked and matched by id; snapshots are never acked). Lets the editor
    // word it "the deck is too large" rather than "that change is too large".
    this.hooks.onRefused?.(env.code, culprit?.ops ?? null, culprit ? undefined : { snapshot: true })
  }

  /**
   * Which frame does this refusal name? The relay quotes no id, so: head of
   * the ack queue by protocol order, CONFIRMED against the size it reported.
   * A mismatch means the refusal was for a frame we don't track — snapshots
   * are never acked, so they never enter the queue — and we must not hand the
   * session somebody else's ops to drop on a guess. Ambiguity → null → the
   * ops stay in the log (retried, at worst refused again and reported again),
   * because a wrong drop is silent permanent data divergence.
   */
  private matchRefused(env: RefusedEnv): Outbound | null {
    // Exact when the relay echoed our id. Everything below is the legacy
    // fallback for relays that don't (and a self-hoster's relay may be a year
    // old) — inferential, so it stays deliberately conservative.
    if (env.k) return this.awaitingAck.find((o) => o.id === env.k) ?? null
    // too-large measures the whole envelope; storage-failed measures i+d only
    const byText = typeof env.got === 'number'
    const want = byText ? env.got! : typeof env.bytes === 'number' ? env.bytes : null
    const size = (o: Outbound) => (byText ? o.text.length : o.bytes)
    const head = this.awaitingAck[0] ?? null
    // room-full carries no size — order is all we have. Too-large costs the edit its
    // content (session.refused), so there the frame must be over the limit itself; one
    // whose size matches `got` is.
    if (want === null) return env.code === 'too-large' && head && head.text.length <= RELAY_FRAME ? null : head
    if (head && size(head) === want) return head
    return this.awaitingAck.find((o) => size(o) === want) ?? null
  }

  /** Rate limited: hold everything for the window, then replay what we sent
   *  into it. Un-acked frames may or may not have landed — re-sending is safe
   *  (the CRDT dedups by actor:seq) and losing them silently is not. */
  private throttle(ms: number, id?: string) {
    const wait = Math.min(Math.max(ms, 1000), 60_000)
    // When the relay names some other frame, ours still gets its own answer.
    if (!id || this.awaitingAck.some((o) => o.id === id)) {
      this.stopAckWait()
      const mine = this.awaitingAck.splice(0)
      const again = mine.filter((o) => ++o.tries <= OnlineTransport.MAX_RETRIES)
      if (again.length < mine.length) { this.stall(); return } // still in the session's log
      this.queue = [...again, ...this.queue]
    }
    if (this.pauseTimer) clearTimeout(this.pauseTimer)
    this.paused = true
    this.pauseTimer = setTimeout(() => {
      this.pauseTimer = null
      this.paused = false
      for (const out of this.queue.splice(0)) this.write(out)
      this.pump()
    }, wait)
    // transient and self-healing, so say it at most once a minute
    const now = Date.now()
    if (now - this.lastLimitNotice > 60_000) {
      this.lastLimitNotice = now
      this.hooks.onRefused?.('rate-limited', null)
    }
  }

  /** write now, or park it (disconnected, or inside a rate-limit backoff) */
  private write(out: Outbound) {
    if (out.ops && this.proofP) { this.park(out); return }
    if (!this.paused && this.ws && this.ws.readyState === WebSocket.OPEN) {
      if (out.ops && this.awaitingAck.length) {
        // One edit frame in flight, always: this one goes after that one's ack,
        // first in line, and the ack wait running stays the only one.
        this.edits = new Map([...out.ops.map((o) => [`${o.a}:${o.s}`, o] as const), ...this.edits])
        return
      }
      try {
        this.ws.send(out.text)
        this.sentSize += out.text.length
      } catch {
        this.park(out) // send threw → onclose will reconnect and flush
        return
      }
      if (out.ops) {
        out.behind = this.unproven?.id
        out.sentAt = this.sentSize
        this.awaitingAck.push(out)
        this.nextEditAt = Date.now() + Math.max(OnlineTransport.EDIT_GAP_MS, out.text.length / OnlineTransport.EDIT_BYTES_PER_MS)
        this.stopAckWait() // a safety net: unreachable while the one-frame guard above holds
        this.ackTimer = setTimeout(() => this.stall(), OnlineTransport.ACK_WAIT_MS + (this.sentSize - this.landedSize) / 20)
      }
      return
    }
    this.park(out)
  }

  // --- edits, one frame at a time ---------------------------------------------

  private frameMax = OnlineTransport.EDIT_FRAME
  private editHead: Frame | null = null

  /** Send the next edit frame, if nothing is in its way. */
  private pump() {
    const ws = this.ws
    if (this.building || !(this.edits.size || (this.wantStore || this.unproven) && this.editHead) || this.awaitingAck.length || this.queue.some((o) => o.ops)) return
    if (this.paused || this.proofP || this.inReplay || this.editTimer || ws?.readyState !== WebSocket.OPEN) return
    const wait = this.nextEditAt - Date.now()
    if (wait > 0) {
      this.editTimer = setTimeout(() => { this.editTimer = null; this.pump() }, wait)
      return
    }
    this.building = true
    void this.buildEdits().catch(() => null).then((out) => {
      this.building = false
      // anything that changed meanwhile starts over: nothing has left `edits` yet
      if (!out || this.ws !== ws || this.paused || this.proofP || this.inReplay) { if (out) this.pump(); return }
      for (const o of out.ops!) this.edits.delete(`${o.a}:${o.s}`)
      if (out.text.length > RELAY_FRAME) { // one edit, and every relay refuses it: say so without sending it
        this.hooks.onRefused?.('too-large', out.ops)
        this.stored(out)
        this.pump()
        return
      }
      this.write(out)
    })
  }

  /** The first edits that fit in one frame, by the size of its final text. */
  private async buildEdits(): Promise<Outbound | null> {
    const ops: Op[] = []
    let size = 0
    for (const op of this.edits.values()) { // a first guess: encryption and base64 add a third
      size += (JSON.stringify(op).length * 4) / 3
      if (ops.length && size > this.frameMax) break
      ops.push(op)
    }
    for (let n = ops.length; ; n >>= 1) {
      const part = ops.slice(0, n)
      const enc = await this.encrypt(JSON.stringify({ ...this.editHead, ops: part }))
      if (!enc) return null
      const id = nextFrameId()
      const env: Record<string, unknown> = { k: id, p: 1, ...enc }
      // sign the ciphertext so the relay verifies authorship while blind.
      if (this.signKey) env.g = await signFrame(this.signKey, enc.i, enc.d)
      const text = JSON.stringify(env)
      if (text.length <= this.frameMax || n === 1) return { id, text, ops: part, bytes: enc.i.length + enc.d.length, tries: 0 }
    }
  }

  private stopAckWait() {
    if (this.ackTimer) { clearTimeout(this.ackTimer); this.ackTimer = null }
  }

  /** No ack: the relay dropped the frame, or the connection is dead. A new
   *  connection sends what the room lacks, and no late ack can be mistaken for
   *  another frame's. */
  private stall() {
    this.stopAckWait()
    if (this.stalls++ < OnlineTransport.MAX_STALLS) { this.ws?.close(); return }
    this.awaitingAck = []
    this.wantStore = false // `ready` asks again
    this.unproven = this.resent = null
    this.pump()
  }

  private park(out: Outbound) {
    this.queue.push(out)
    if (this.queue.length > 500) this.queue.shift()
  }

  private async onEnvelope(text: string) {
    let env: {
      i?: string; d?: string; q?: number; snap?: number; ctl?: string; p?: string
      /** the writer signature the relay VERIFIED before fanning this out */
      g?: string
      /** blob write ticket — only ever sent to a socket that proved its key */
      wt?: string
      /** possession nonce on `ready`: sign it to prove the `?w=` key is ours */
      c?: string
      /** broadcast: the audience stream tag, the verb name, the count */
      s?: string
      n?: number
    } & RefusedEnv
    try {
      env = JSON.parse(text)
    } catch {
      return
    }
    // the owner revoked a key; if it's OURS, stand down for good (the relay
    // refuses our reconnects anyway — don't retry into a wall of 403s)
    if (env.ctl === 'revoked') {
      if (typeof env.p === 'string' && env.p) this.hooks.onRevoked?.(env.p)
      if (env.p && env.p === this.myPub) {
        console.info('[bento-sync] this copy’s access was revoked by the owner')
        this.close()
        return
      }
      // a removal re-mints the room's blob ticket (the removed copy still holds
      // the old one); the relay sends the replacement to PROVEN sockets only
      if (typeof env.wt === 'string') this.writeTicket = env.wt
      return
    }
    // The ticket arrives on its own frame, after `prove` — never on `ready`.
    // Presenting the owner's PUBLIC key hash-matches the room name, and every
    // reader copy carries that key; a ticket issued on the hash-match alone
    // would go to any reader. Only a socket that signed the relay's nonce with
    // the matching PRIVATE key is handed one.
    if (env.ctl === 'wt') {
      if (typeof env.wt === 'string') this.writeTicket = env.wt
      this.resolveWriteReady()
      this.settleShowWaits(true)
      this.settleProof()
      return
    }
    // the relay would not take a frame and said so (v1.0.9 relay and later;
    // older relays never send this, which is why every path here is additive)
    if (env.ctl === 'refused') {
      this.handleRefusal(env)
      return
    }
    // ——— broadcast control, no encrypted body ———
    if (env.ctl === 'audckpt') { this.hooks.onShowCheckpoint?.(); return }
    if (env.ctl === 'audcount') { if (typeof env.n === 'number') this.hooks.onShowCount?.(env.n); return }
    if (env.ctl === 'ack' || env.ctl === 'ready') {
      // one ack = the oldest un-acked persisted frame landed
      if (env.ctl === 'ack') {
        const landed = this.awaitingAck.shift()
        this.landedSize = landed?.sentAt ?? this.landedSize
        this.stopAckWait()
        this.stalls = 0
        this.proven(landed)
        // the frame without edits: everything before it is there, and no snapshot has its number
        if (this.wantStore && typeof env.q === 'number' && landed?.ops && !landed.ops.length) {
          this.wantStore = false
          this.storeAt(env.q)
        } else this.stored(landed)
        this.pump()
      }
      // A lower number than it gave before: the room was emptied, or it is another relay.
      // What it holds now was not sent, as we said how far we were: once more, from the start.
      if (env.ctl === 'ready' && typeof env.q === 'number' && env.q < this.seq) {
        this.seq = 0
        this.ws?.close()
        return
      }
      if (typeof env.q === 'number') {
        this.saveSeq(env.q)
        this.maybeSnapshot(env.q)
      }
      if (env.ctl === 'ready' && typeof env.q !== 'number') {
        // An AUDIENCE ready: `bc`/`v`, no `q`. The audience is receive-only and
        // has no op log to replay or snapshot — running the collab path below
        // would make it try to upload one. It is simply live now.
        this.inReplay = false
        this.resolveWriteReady()
        return
      }
      if (env.ctl === 'ready') {
        // `c` is the relay's possession challenge, present only for a socket
        // whose `?w=` hash-matched the room. Answer it and the ticket follows on
        // its own `wt` frame; a reader (no signing key) cannot answer and never
        // gets one. No `c` at all = an older relay, or we joined as a reader —
        // in both cases uploads take the room token and there is nothing to
        // wait for, so writes are released now.
        if (typeof env.c === 'string' && this.signKey && this.roomName) {
          if (!this.proofP) this.openProof()
          void this.prove(env.c)
        } else {
          this.resolveWriteReady()
          this.settleShowWaits(true)
          this.settleProof()
        }
        this.inReplay = false
        this.edits.clear() // onReady sends them again, in log order
        const wantSnap = this.hooks.onReady(this.replaySeen, env.q ?? 0)
        this.replaySeen = new Set()
        // The relay keeps a snapshot only if its number is higher than the stored one's, and
        // says nothing when it drops one. With no edit since, the number is the same: so an
        // edit frame goes first, an empty one if there is nothing to send, for a number of
        // its own (see the ack above).
        if (wantSnap === 'store') { this.wantStore = this.mayWrite; this.pump(); return }
        // fresh rooms and just-merged forks get a snapshot immediately so
        // late joiners converge without needing the full op log
        if (wantSnap || env.q === 0) void this.uploadSnapshot(env.q ?? 0)
      }
      return
    }
    if (!env.i || !env.d || !this.key) return
    let payload: unknown
    try {
      const pt = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: b64u.dec(env.i) as BufferSource },
        this.key,
        b64u.dec(env.d) as BufferSource,
      )
      payload = JSON.parse(new TextDecoder().decode(pt))
    } catch {
      return // wrong key / corrupted — ignore
    }
    if (typeof env.q === 'number') this.saveSeq(env.q)
    // ——— broadcast reception (audience side). These arrive pre-routed by the
    // relay, which only fans them to audience sockets and verified every
    // signed one; the payload is under Ke, which only show participants hold.
    // So they do not go through vouched() — that is the ROOM's read-only
    // guarantee, a different trust path from the relay-routed show stream. ———
    if (env.s === 'aud' && !env.ctl) {
      const f = payload as { ops?: Op[]; view?: Op[] }
      if (f?.ops) this.hooks.onShowOps?.(f.ops, Array.isArray(f.view) ? f.view : undefined)
      return
    }
    if (env.ctl === 'audsnap') {
      const sn = payload as { doc: SyncDoc; state: SyncStateJSON }
      if (sn?.doc && sn.state) this.hooks.onShowSnap?.(sn.doc, sn.state)
      return
    }
    if (env.ctl === 'nav' || env.ctl === 'black' || env.ctl === 'laser') {
      this.hooks.onShowVerb?.(env.ctl, payload)
      return
    }
    if (env.snap === 1) {
      if (!this.vouched(env)) return
      const s = payload as { doc: SyncDoc; state: SyncStateJSON }
      if (s && s.doc && s.state) this.hooks.onSnap(s.doc, s.state, env.q)
      return
    }
    const frame = payload as Frame
    // Decrypting a frame proves the sender holds the READ key — which every
    // copy carries, read-only ones included. Authorship is a separate question
    // and only the relay can answer it, so content-bearing frames are refused
    // without its stamp.
    if ((frame.t === 'ops' || frame.t === 'snap') && !this.vouched(env)) return
    // What the room is said to hold decides whether we store: only from who may write, as
    // the relay checked, and no number that the relay has not given yet.
    if (frame.t === 'need' && frame.stored !== undefined && !(this.vouched(env) && frame.stored <= this.seq)) delete frame.stored
    if (this.inReplay && frame.t === 'ops') {
      for (const op of frame.ops) if (isOp(op)) this.replaySeen.add(`${op.a}:${op.s}`)
    }
    this.onFrame(frame)
  }

  private inReplay = true

  /**
   * Did the relay vouch for this envelope? In a signed room it stamps exactly
   * what it checked: `q` on a frame it persisted (verified before storage) and
   * an echoed `g` on a signed frame it fanned out. An unstamped frame reached
   * us because someone encrypted it with the room key — a read-only copy can
   * do that, and a blind relay cannot tell the ciphertext of an op batch from
   * the ciphertext of a presence beat, so it forwards both. Refusing the
   * unstamped ones HERE is what makes read-only hold for live peers and not
   * just for the persisted log.
   *
   * Legacy `r` rooms have no signatures at all: gating them would drop every
   * frame, so they stay on the pre-signing trust model.
   */
  private vouched(env: { q?: number; g?: string }): boolean {
    return !this.signedRoom || typeof env.q === 'number' || typeof env.g === 'string'
  }

  /** Answer the relay's possession challenge: sign `prove.<nonce>.<room>` with
   *  the key we presented as `?w=`. The room name is in the signed text so a
   *  signature can never be replayed into another room, and the nonce is
   *  per-socket and single-use so it cannot be replayed into this one. */
  private async prove(nonce: string) {
    if (!this.signKey || !this.ws) return
    try {
      const g = await signWith(this.signKey, `prove.${nonce}.${this.roomName}`)
      this.ws.send(JSON.stringify({ ctl: 'prove', g }))
    } catch {
      // cannot sign → we are effectively a reader; do not hold writes forever
      this.resolveWriteReady()
      this.settleProof()
    }
  }

  /** Start waiting on this connection's proof (see `proofP`). */
  private openProof() {
    this.settleProof()
    let done!: () => void
    const p = new Promise<void>((r) => { done = r })
    const timer = setTimeout(() => this.settleProof(), OnlineTransport.PROOF_WAIT_MS)
    this.proofP = p
    this.settleProof = () => {
      clearTimeout(timer)
      if (this.proofP === p) this.proofP = null
      this.settleProof = () => {}
      done()
      // the op batches parked behind the proof, in the order they were sent
      if (!this.paused && this.ws && this.ws.readyState === WebSocket.OPEN) {
        for (const out of this.queue.splice(0)) this.write(out)
        this.pump()
      }
    }
  }
  static PROOF_WAIT_MS = 10_000

  private snapInFlight = false
  /** a snapshot the room lacks is to be uploaded, after the next acknowledged edit frame */
  private wantStore = false
  /** characters sent on this connection, and up to the last frame that was acknowledged:
   *  an answer is not late while what was sent before it is still on its way */
  private sentSize = 0
  private landedSize = 0
  private storeAgain = false
  private storeTimer: ReturnType<typeof setTimeout> | null = null
  private storeWait = 0
  store() {
    if (!this.mayWrite) return
    this.wantStore = true
    this.pump()
  }
  /** Our snapshot was refused: it is offered again, at longer and longer intervals. */
  private notStored(code: string) {
    this.unproven = null
    this.hooks.onSnapStored?.(null, code)
    if (code === 'too-large' || this.storeTimer) return
    this.storeWait = Math.min(Math.max(OnlineTransport.FORK_RETRY_MS, this.storeWait * 2), OnlineTransport.FORK_RETRY_MAX_MS)
    this.storeTimer = setTimeout(() => { this.storeTimer = null; this.store() }, this.storeWait)
  }
  /** The last snapshot sent, until it is known to be in the room. The relay acknowledges
   *  none. It does acknowledge edits, in the order they came, so the answer to an edit frame
   *  sent behind the snapshot says that this was dealt with, and a refusal has come before
   *  it. (Not the answer to a ping: the platform gives that by itself, at any time.)
   *  `sure`: false when its number may have been taken by another one. */
  private unproven: { id: string; state: SyncStateJSON; q: number; sure: boolean } | null = null
  private proven(by: Outbound | undefined) {
    const u = this.unproven
    if (!u || by?.behind !== u.id) return
    if (!u.sure) { this.notStored('room-full'); return }
    this.unproven = null
    this.storeWait = 0
    this.hooks.onSnapStored?.(u.state, undefined, u.q)
  }
  /** The relay drops what a view-only copy writes, so it is not sent at all. */
  private get mayWrite(): boolean { return !this.audienceMode && (!this.signedRoom || !!this.signKey) }

  /**
   * Store under the number `q`. The relay then drops the edits up to `q`, and those that
   * still wait for their place are in no snapshot: so they go once more first, under numbers
   * after it, and are there behind the snapshot for whoever joins.
   */
  private storeAt(q: number) {
    const again = this.hooks.getWaiting?.() ?? []
    if (!again.length) { void this.uploadSnapshot(q, true); return }
    this.resent = { q, left: new Set(again.map((o) => `${o.a}:${o.s}`)) }
    for (const o of again) this.edits.set(`${o.a}:${o.s}`, o)
  }
  private resent: { q: number; left: Set<string> } | null = null
  private stored(landed: Outbound | undefined) {
    const r = this.resent
    if (!r) return
    for (const o of landed?.ops ?? []) r.left.delete(`${o.a}:${o.s}`)
    if (r.left.size) return
    this.resent = null
    void this.uploadSnapshot(r.q, true)
  }

  /** every SNAP_EVERY persisted ops, upload a fresh encrypted snapshot */
  private maybeSnapshot(q: number) {
    if (q === 0 || q % SNAP_EVERY !== 0) return
    if (this.hooks.getWaiting?.().length) { this.store(); return }
    void this.uploadSnapshot(q)
  }

  /** encrypt + store the current (doc, state) as the room's snapshot */
  async uploadSnapshot(q: number, owed = false, sure = true) {
    if (!this.mayWrite) return
    if (this.snapInFlight) { this.storeAgain ||= owed; return } // the one on its way may be older
    this.snapInFlight = true
    try {
      // The snapshot goes after this socket's proof, not alongside it. Taken
      // after the wait, so it covers at least `q`.
      if (this.proofP) await this.proofP
      const snap = this.hooks.getSnapshot()
      const text = await this.encrypt(JSON.stringify(snap))
      if (text && this.ws && this.ws.readyState === WebSocket.OPEN) {
        const id = nextFrameId()
        const env: Record<string, unknown> = { k: id, snap: 1, q, i: text.i, d: text.d }
        if (this.signKey) env.g = await signFrame(this.signKey, text.i, text.d)
        const { ws } = this // it can close while this is signed
        if (ws?.readyState !== WebSocket.OPEN) return
        const frame = JSON.stringify(env)
        ws.send(frame)
        this.sentSize += frame.length
        this.unproven = { id, state: snap.state, q, sure }
      }
    } finally {
      this.snapInFlight = false
      if (this.storeAgain) { this.storeAgain = false; this.store() }
      else this.pump()
    }
  }

  private async encrypt(plain: string, key: CryptoKey | null = this.key): Promise<{ i: string; d: string } | null> {
    if (!key) return null
    const iv = new Uint8Array(12)
    crypto.getRandomValues(iv)
    const ct = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: iv as BufferSource },
      key,
      new TextEncoder().encode(plain),
    )
    return { i: b64u.enc(iv), d: b64u.enc(new Uint8Array(ct)) }
  }

  // ——— BROADCAST: the presenter's audience stream ———
  // The presenter's socket carries the room key (this.key). A show's audience
  // holds a SEPARATE show key Ke; the presenter encrypts a second copy of each
  // op batch and each control frame under Ke, tagged s:'aud', and the relay
  // routes those to audience sockets only. Only the presenter side needs this:
  // an audience copy's own this.key already IS Ke (its collab.key is the show
  // key), so it decrypts s:'aud' frames on the ordinary path below.
  private showKey: CryptoKey | null = null
  /** counts setShowKey calls: whose show a frame belongs to */
  private showEra = 0
  /** a `live` went out and no `end` after it */
  private onAir = false
  private showQueue: Promise<unknown> = Promise.resolve()
  private inbox: Promise<unknown> = Promise.resolve()
  /** an `end` could not be sent */
  private endOwed = false
  /** when the relay was last heard */
  private heard = Date.now()
  /** what `heard` was when the connection was lost; 0 = there is one */
  private lostAt = 0
  private woke = false
  private hear() {
    // The first word after a long silence was on its way before the computer slept.
    const slept = Date.now() - this.heard > 2 * SHOW_GRACE_MS && !this.woke
    this.woke = slept
    if (!slept) this.heard = Date.now()
  }

  /** Install (or clear) the show key. Raw AES-GCM key, base64url. */
  async setShowKey(rawB64: string | null): Promise<void> {
    if (this.audienceMode) return
    const era = ++this.showEra
    this.showKey = null
    if (!rawB64) return
    this.endOwed = false // a new show takes over from the one that ended
    const key = await crypto.subtle.importKey('raw', b64u.dec(rawB64) as BufferSource, 'AES-GCM', false, ['encrypt'])
    if (era === this.showEra) this.showKey = key
  }

  /**
   * Send one show frame. They leave in the order they were asked for (sealing and
   * signing take their time), and one asked for before the show key was replaced
   * or cleared does not leave at all. `end` does: it is what ends that show.
   * Resolves whether the frame went out.
   */
  private showFrame(make: () => Promise<Record<string, unknown> | null>, end = false): Promise<boolean> {
    if (this.audienceMode) return Promise.resolve(false)
    const era = this.showEra
    const sent = this.showQueue.then(async () => {
      const stale = () => !end && era !== this.showEra
      if (stale() || (end && !this.onAir)) return false
      const frame = await make()
      if (!frame || stale()) return false
      if (this.ws?.readyState !== WebSocket.OPEN) {
        if (end) this.endOwed = true
        return false
      }
      this.ws.send(JSON.stringify(frame))
      if (frame.ctl === 'live' || end) this.onAir = !end
      return true
    }).catch(() => false) // the socket is gone, or could not sign
    this.showQueue = sent
    return sent
  }

  /** One op batch to the audience: sealed under Ke, tagged s:'aud'. NEVER
   *  persisted by the relay (it ignores p on this stream), so it does not join
   *  the resend log — a dropped aud batch is recovered by the next audsnap, not
   *  by replay. Silent no-op if there is no show key or the socket is gone. */
  sendAud(ops: Op[], view?: Op[]): Promise<boolean> {
    const text = JSON.stringify({ t: 'ops', a: 'show', ops, view })
    return this.showFrame(async () => {
      const enc = await this.encrypt(text, this.showKey)
      return enc && { s: 'aud', i: enc.i, d: enc.d }
    })
  }

  /** The whole (already app-projected) document to the audience, under Ke. */
  sendAudSnap(doc: SyncDoc, state: SyncStateJSON): Promise<boolean> {
    const text = JSON.stringify({ doc, state })
    return this.showFrame(async () => {
      const enc = await this.encrypt(text, this.showKey)
      return enc && { ctl: 'audsnap', i: enc.i, d: enc.d }
    })
  }

  /** A control verb. live/end sign the literal; nav/black encrypt their payload
   *  under Ke and sign the ciphertext with the stream in the text (so a
   *  room-stream signature cannot be replayed as the audience's); laser is
   *  unsigned. The relay checks all of this against the socket's proven key. */
  sendVerb(kind: 'live' | 'end' | 'nav' | 'black' | 'laser', payload?: unknown): Promise<boolean> {
    if (kind === 'live' || kind === 'end') {
      return this.showFrame(async () => ({ ctl: kind, g: this.signKey ? await signWith(this.signKey, kind) : undefined }), kind === 'end')
    }
    const text = JSON.stringify(payload ?? null)
    return this.showFrame(async () => {
      const enc = await this.encrypt(text, this.showKey)
      if (!enc || kind === 'laser') return enc && { ctl: kind, s: 'aud', i: enc.i, d: enc.d }
      const g = this.signKey ? await signFrame(this.signKey, `${kind}.aud.${enc.i}`, enc.d) : undefined
      return { ctl: kind, s: 'aud', i: enc.i, d: enc.d, g }
    })
  }

  send(frame: Frame) {
    // An audience socket is receive-only: it never puts a protocol frame on the
    // wire (the relay would drop it, but not sending it is the guarantee). The
    // keepalive ping is not a protocol frame and is left alone.
    if (this.audienceMode) return
    if ((frame.t === 'snap' || frame.t === 'ops') && !this.mayWrite) return
    if (frame.t === 'ops') {
      if (this.ws?.readyState !== WebSocket.OPEN) return // `ready` sends them, from the log
      this.editHead = frame
      for (const o of frame.ops) this.edits.set(`${o.a}:${o.s}`, o)
      this.pump()
      return
    }
    void (async () => {
      const enc = await this.encrypt(JSON.stringify(frame))
      if (!enc) return
      let env: Record<string, unknown> = enc
      const id = nextFrameId()
      const claim = frame.t === 'need' && frame.stored !== undefined
      if (claim && this.signKey) env = { k: id, ...enc, g: await signFrame(this.signKey, enc.i, enc.d) }
      if (frame.t === 'snap' && this.signKey) {
        // A rejoining fork's snapshot is ephemeral (never persisted) but it
        // REPLACES what every live peer holds — the same authority as an op
        // batch, and it used to travel unsigned. Sign it so the relay can
        // vouch for it; peers now refuse a `snap` it hasn't stamped.
        // Named (`k`) so a refusal can be matched to it and the fork sent
        // again later (see retryFork).
        env = { k: id, ...enc, g: await signFrame(this.signKey, enc.i, enc.d) }
        this.forkSent.set(id, frame)
        if (this.forkSent.size > 16) this.forkSent.delete(this.forkSent.keys().next().value!)
      }
      // remember what rode in the frame so a refusal can name it
      this.write({ id, text: JSON.stringify(env), ops: null, bytes: enc.i.length + enc.d.length, tries: 0, snap: frame.t === 'snap' })
    })()
  }

  /** Frames of fork snapshots sent on this transport, by frame id (recent 16). */
  private forkSent = new Map<string, Frame>()
  private forkRetryTimer: ReturnType<typeof setTimeout> | null = null
  private forkRetryMs = 0
  /** first wait before a refused fork snapshot is sent again; doubles per
   *  refusal up to FORK_RETRY_MAX_MS */
  static FORK_RETRY_MS = 60_000
  static FORK_RETRY_MAX_MS = 3_600_000

  /** Send a refused fork snapshot again after a backoff, as the CURRENT
   *  snapshot (it may have moved on). Not for `too-large`: the same deck
   *  would not fit next time either. */
  private retryFork(frame: Frame, code: string) {
    if (this.closed) return
    if (code === 'too-large') {
      console.warn('[bento-sync] relay refused this copy’s fork snapshot as too large')
      return
    }
    this.forkRetryMs = Math.min(Math.max(OnlineTransport.FORK_RETRY_MS, this.forkRetryMs * 2), OnlineTransport.FORK_RETRY_MAX_MS)
    if (this.forkRetryTimer) clearTimeout(this.forkRetryTimer)
    this.forkRetryTimer = setTimeout(() => {
      this.forkRetryTimer = null
      if (this.closed) return
      const s = this.hooks.getSnapshot()
      this.send({ ...frame, doc: s.doc, state: s.state } as Frame)
    }, this.forkRetryMs)
  }

  close() {
    this.closed = true
    this.unhear()
    if (this.retryTimer) { clearTimeout(this.retryTimer); this.retryTimer = null }
    if (this.pauseTimer) { clearTimeout(this.pauseTimer); this.pauseTimer = null }
    if (this.editTimer) { clearTimeout(this.editTimer); this.editTimer = null }
    this.stopAckWait()
    if (this.forkRetryTimer) { clearTimeout(this.forkRetryTimer); this.forkRetryTimer = null }
    if (this.storeTimer) { clearTimeout(this.storeTimer); this.storeTimer = null }
    this.stopHeartbeat()
    this.ws?.close()
    this.ws = this.hangUp = null
    this.setStatus('closed')
  }

  /** OWNER action: revoke one member key (or an invite key — cutting off every
   *  copy descended from that invite). Signed `rev.${pub}`; the relay stores it,
   *  drops that key's future writes/joins, and fans out a `revoked` note. */
  async revokeKey(pub: string, ownerPub: string, ownerPriv: string): Promise<boolean> {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false
    const g = await signText(ownerPriv, `rev.${pub}`)
    this.ws.send(JSON.stringify({ ctl: 'revoke', p: pub, o: ownerPub, g }))
    this.hooks.onRevoked?.(pub)
    return true
  }
}

// --- share/join glue --------------------------------------------------------

let active: OnlineTransport | null = null

export function onlineTransport(): OnlineTransport | null {
  return active
}

/** inert stand-in when a re-keyed document has no collab config */
class NullTransport implements Transport {
  readonly kind = 'off'
  send() {}
  close() {}
}

/** does this document want its relay connected? (absent `on` = true: v0.8.0
 * files only carried collab while actively shared) */
export function sharingOn(store: Store): boolean {
  const c = store.doc.collab
  return !!c?.room && !!c.key && c.on !== false
}

/** Has nobody shared this document yet? A copy of its file connects to nobody. (One that
 *  is off for another reason was shared once, and copies of it may be out there.) */
export function neverShared(store: Store): boolean {
  const c = store.doc.collab
  return c?.on === false && c.shared === false
}

/** connect the session to the relay in doc.collab (no-op unless sharing is on) */
export function joinFromDoc(session: SyncSession, store: Store): OnlineTransport | null {
  if (offlineEnabled()) return null // the hard no-network switch wins over everything
  if (active) return active
  if (!sharingOn(store) || session.staysOff()) return null
  session.addTransport((docId, onFrame) => {
    // re-invoked whenever the session re-keys (doc replaced): consult the
    // CURRENT document — its collab config may differ or be off
    const collab = store.doc.collab
    if (!collab?.room || !collab.key || collab.on === false || store.doc.docId !== docId || hasOldKeys(collab)) {
      active = null
      if (hasOldKeys(collab)) queueMicrotask(() => session.staysOff())
      return new NullTransport()
    }
    active?.close()
    // Auth shape per copy: reader → none (unsigned, relay drops writes);
    // v2 owner → direct with ownerPriv; v2 member → invite chain (device key
    // minted per-machine); legacy → the shared writer key pair.
    let auth: AuthSpec | undefined
    if (collab.role === 'audience') {
      // An AUDIENCE copy: its collab.key is the show key Ke, its invite is the
      // owner-signed `audience` ticket. It joins on the chain (ivr=audience,
      // set from the invite role) and the transport makes it receive-only. No
      // audience invite, no join — there is nothing to fall back to.
      if (collab.owner && collab.invite) {
        auth = { kind: 'chain', owner: collab.owner, invite: collab.invite, docId }
      }
    } else if (collab.role !== 'reader') {
      if (collab.v === 2 && collab.owner && collab.ownerPriv) {
        auth = { kind: 'direct', pub: collab.owner, priv: collab.ownerPriv }
      } else if (collab.v === 2 && collab.owner && collab.invite) {
        auth = { kind: 'chain', owner: collab.owner, invite: collab.invite, docId }
      } else if (collab.writerPub) {
        auth = { kind: 'direct', pub: collab.writerPub, priv: collab.writerPriv }
      }
    }
    active = new OnlineTransport(collab.room, collab.key, docId, onFrame, {
      onSnap: (doc, state, q) => session.applySnapshot(doc, state, true, q),
      onSnapStored: (state, code, q) => session.roomStored(state, code, q),
      getSnapshot: () => session.snapshot(),
      getWaiting: () => session.unplaced(),
      onOpen: () => session.hello(),
      onReady: (seen, q) => session.onRelayReady(seen, q),
      onRefused: (code, ops, opts) => {
        session.refused(code, ops, opts)
      },
      onShowOps: (ops, view) => session.applyShowOps(ops, view),
      onShowSnap: (doc, state) => session.applyShowSnap(doc, state),
      onShowVerb: (kind, payload) => session.showVerb(kind, payload),
      onShowCheckpoint: () => session.showCheckpoint(),
      onShowCount: (n) => session.showCount(n),
      onShowClosed: (code) => session.showClosed(code),
      onLost: (heard) => session.showLost(heard),
      onRevoked: (pub) => session.noteRevoked(pub, roomIdOf(collab.room)), // (this connection's room: the document may have another by then)
      onOldKeys: () => session.staysOff(),
    }, auth)
    return active
  })
  return active
}

/** Apply a sharing/collab change WITHOUT an undo step. collab is per-copy
 *  capability + config, never document content, so a user's Cmd-Z must not
 *  toggle it: an undone "Stop sharing" left the flag ON with no connection (UI
 *  and session disagreeing), and an undone key rotation would restore a revoked
 *  key. The doc is still marked dirty so the change saves, and 'doc' is emitted
 *  so the Live UI refreshes, but it never goes through store.commit (which pushes
 *  undo). collab is excluded from the sync diff, so emitting 'doc' sends no op. */
function markShared(store: Store, fn: () => void, dirty = true) {
  fn()
  if (!dirty) return // 'doc' alone counts as an edit in bento/type
  store.setDirty(true)
  store.emit('doc')
}

/** flip sharing on and connect — the "Start live session" action.
 * The one place where a document is shared for the first time, and gets its keys then
 * (nextKeys). Call it BEFORE a copy is made to send: a copy carries `on` and the keys as
 * they are. An app that makes the copy first asks nextKeys itself and hands them in. */
export async function startSharing(session: SyncSession, store: Store, next?: NextKeys | null): Promise<OnlineTransport | null> {
  if (active && !offlineEnabled()) return active
  if (!store.doc.collab) {
    const creds = await mintCollab()
    markShared(store, () => { store.doc.collab = creds })
  }
  const { docId } = store.doc
  let first = false
  for (;;) {
    const old = store.doc.collab
    next ??= await nextKeys(old)
    if (store.doc.docId !== docId) return null // another document was opened: nobody shared that one
    const c = store.doc.collab
    first = !!next && !!c && neverShared(store) && c.room === next.sealed.room
    // loaded again or undone meanwhile, never shared and with other keys: those are not its keys either
    if (first || c === old || !c || !neverShared(store) || !c.ownerPriv) break
    next = undefined
  }
  if (session.staysOff()) return null // access was reset: nothing is switched on, and no copy may be written
  const offline = offlineEnabled()
  if (active && !offline) return active
  if (first) session.takeKeys(next!)
  // Nothing connects in offline mode, and nothing is switched on. But a copy can be made, and
  // whoever gets it must find this document later: so it has its keys from here on.
  if (offline) {
    if (first) markShared(store, () => { delete store.doc.collab!.shared })
    return null
  }
  // until a person's choice is told (tellTabs) or the action settled (settleShare)
  if (!sharingOn(store)) session.sharingOpen = true
  switchOn(store)
  return joinFromDoc(session, store)
}

/** The document's switch alone: no connection, and no other tab is told. */
export function switchOn(store: Store) {
  markShared(store, () => {
    store.doc.collab!.on = true
    delete store.doc.collab!.shared
  })
}

/** When a share action began: the time, for the other tabs, and how many choices this
 *  page had heard of by then. The clock can be set, so only the count tells what came
 *  first here (session.chose, session.cancelled). */
export interface ShareMark { at: number; heard: number }
let choicesHeard = 0
export const countChoice = (): number => ++choicesHeard
export const shareMark = (): ShareMark => ({ at: Date.now(), heard: choicesHeard })

/** How a document stands before a share action, and when that began, for settleShare. */
export const shareState = (store: Store) => ({ on: store.doc.collab?.on, shared: store.doc.collab?.shared, collab: store.doc.collab, at: shareMark() })

/**
 * A share action is over. It switched the document on before it wrote the copy, so
 * that the copy connects. If no copy was written (the file dialog was cancelled, or
 * the write failed), a document that was off goes back to that. What a person chose in
 * another tab meanwhile comes before either.
 */
export function settleShare(session: SyncSession, store: Store, before: ReturnType<typeof shareState>, written: boolean) {
  if (written && (session.sharingOpen || sharingOn(store))) { session.chose(true, before.at); return }
  if (session.cancelled(before.at) || before.on !== false) return
  // written in offline mode: off, with the keys the copy has, in the other tabs too
  if (written && !neverShared(store)) { session.chose(false, before.at); return }
  switchOff(session, store)
  // never shared, with the keys it had: those that no copy was written with are for the next time
  const c = store.doc.collab
  // (a file loaded over it meanwhile has its own)
  if (before.shared !== false || !c || !before.collab || (c.room !== before.collab.room && session.movedFrom(c.room) !== before.collab.room)) return
  markShared(store, () => { store.doc.collab = { ...withKeys(c, before.collab!), on: false, shared: false } })
}

/**
 * Offline-mode disconnect: drop the relay WITHOUT touching doc.collab.on —
 * the document's sharing intent is unchanged; this viewer just won't
 * network. Turning offline mode off re-joins via the normal path.
 */
export function disconnectOnline(session: SyncSession) {
  if (active) {
    session.removeTransport(active)
    active = null
  }
}

/** A person stops sharing: off, disconnected, and so are this browser's other tabs of
 * the document. Credentials stay — copies saved during the session can rejoin if
 * sharing is turned back on. */
export function stopSharing(session: SyncSession, store: Store) {
  switchOff(session, store)
  session.chose(false)
}

/** Off and disconnected in this tab, without telling the others. */
export function switchOff(session: SyncSession, store: Store, dirty = true) {
  if (active) {
    session.removeTransport(active)
    active = null
  }
  if (store.doc.collab && store.doc.collab.on !== false) {
    markShared(store, () => {
      store.doc.collab!.on = false
      delete store.doc.collab!.shared // stopped, not never shared: an older version leaves this behind
    }, dirty)
  }
}

/** revocation: mint a fresh room + key. Every previously sent copy loses
 * access; only copies saved AFTER this can join future sessions. */
export async function rotateKeys(session: SyncSession, store: Store) {
  // New keys do not change whether this file joins: a live one goes on in the new
  // room; one that is off stays off, and nobody has a copy for the new room yet.
  const on = store.doc.collab ? store.doc.collab.on !== false : false
  const c = store.doc.collab, own = c && !neverShared(store) && ownCopy(c) ? c.room : null
  if (own) { noteReset(own); lsSet(keptAs(own), '{"reset":true}') }
  // Other tabs hold the old keys: they stop. The new ones are not sent to them.
  if (own) session.tellReset(own) // before the plain stop, which has another message
  stopSharing(session, store)
  const fresh = await mintCollab()
  fresh.on = on
  if (on) delete fresh.shared
  markShared(store, () => {
    // fresh keys = the revocation; carry the rotate-survivors (sync, links) from
    // the old block (kernel/src/docfields.ts COLLAB_ROTATE_KEEP). Not a commit —
    // a key reset is connection state, not an undoable edit (#605).
    store.doc.collab = carryThroughRotation(fresh, store.doc.collab)
  })
}
