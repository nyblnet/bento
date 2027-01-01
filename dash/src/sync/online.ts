// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento-sync online transport for dash — E2EE WebSocket to the blind relay
// (server/sync-worker). Every frame is AES-GCM encrypted with the room key
// from doc.collab.key; the relay sees ciphertext, fan-out routing, and nothing
// else. Auth is possession-proof: ?tok= is a hash of the key.
//
// THIS IS A PORT of slides/src/sync/online.ts, deliberately close to the
// original, and the differences are only the types it names (DashDoc, dash's
// Store, dash's Op/SyncStateJSON). Everything load-bearing — the room-id
// commitment, the owner→invite→member signature chain, the 25s keepalive, the
// refusal handling, the replay bookmark being memory-only — is unchanged,
// because every one of those lines was paid for by a bug in production and
// none of them are slides-shaped.
//
// Why a port and not an import: slides' module reaches into slides' store,
// model and update modules, so importing it would pull the whole slides app
// into dash's bundle. PLATFORM §9 already names this — the collab engine and
// relay are "shared but NOT yet in kernel/", and genericizing them is its own
// project. When that project happens, this file and its slides twin are the
// two callers to reconcile. The protocol they speak is IDENTICAL, which is the
// property that matters: one relay, one wire format, two apps.
//
// Relay contract: docs/relay-design.md. Threat model: docs/collab-design.md.

import type { Store } from '../store.ts'
import type { DashDoc } from '../model.ts'
import type { Op, SyncStateJSON } from './crdt.ts'
import type { Frame, RefusalCode, SyncSession, Transport } from './session.ts'
import { isActor } from './presence.ts'
import { offlineEnabled } from '../../../kernel/src/update.ts'
import { netWebSocket, onOfflineSwitch } from '../../../kernel/src/net.ts'
import { lsGet, lsSet } from '../../../kernel/src/storage.ts'
import { hasOldKeys, keptKeys, neverSharedYet, nextKeys, noteReset, ownCopy, seal, stores, wasReset, type NextKeys } from './keys.ts'
import { carryThroughRotation, collabForReader, collabForInvite } from '../../../kernel/src/docfields.ts'

export const DEFAULT_SYNC_HOST = 'wss://sync.bento.page'
const SNAP_EVERY = 200 // ops between encrypted snapshot uploads
const SNAP_GATHER_MS = 5000 // …and between those for deleted sheets

export const b64u = {
  enc(bytes: Uint8Array): string {
    let s = ''
    for (const b of bytes) s += String.fromCharCode(b)
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  },
  dec(s: string): Uint8Array {
    const b = atob(s.replace(/-/g, '+').replace(/_/g, '/'))
    const out = new Uint8Array(b.length)
    for (let i = 0; i < b.length; i++) out[i] = b.charCodeAt(i)
    return out
  },
}

export function mintRoomKey(): string {
  const bytes = new Uint8Array(32)
  crypto.getRandomValues(bytes)
  return b64u.enc(bytes)
}

const EC = { name: 'ECDSA', namedCurve: 'P-256' } as const
const SIGN_ALG = { name: 'ECDSA', hash: 'SHA-256' } as const

/** Import a signing private key (PKCS#8, base64url) for op frames. */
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

export type CollabInvite = { pub: string; priv: string; role: 'writer' | 'commenter'; exp?: number; sig: string }

/**
 * The `collab` block as this app writes it. dash's model.ts types the field as
 * `unknown` on purpose (it is credentials, not document content), so the shape
 * lives here — where the code that reads it lives.
 */
export interface CollabBlock {
  room: string
  key: string
  on?: boolean
  /** `false`: nobody has shared this workbook yet, and no copy of it has these keys. Gone from the first share on. */
  shared?: false
  v?: number
  owner?: string
  ownerPriv?: string
  invite?: CollabInvite
  /** legacy 1.0.2-era shared writer key */
  writerPub?: string
  writerPriv?: string
  /**
   * What this COPY may do. Absent or 'writer' = it writes; 'reader' = a live
   * viewer; 'audience' = a live-SHOW member (kernel sync, #454) whose transport
   * is receive-only. Typed to the kernel's own union — it was narrower here,
   * which is how a role the kernel can hand us came to be read as a writer.
   * See `copyCanWrite`.
   */
  role?: 'writer' | 'reader' | 'audience'
  /** in a FILE only: session.ts `stampInto` puts it there and `attach` takes it out */
  sync?: SyncStateJSON
}

/**
 * May THIS COPY write to its room?
 *
 * An ALLOWLIST, failing closed. Both gates used to ask `role !== 'reader'`,
 * which says yes to every role invented after it — so an 'audience' copy
 * offered its owner-signed show ticket as WRITE auth and called itself an
 * Editor in presence. A future role that can write will show as view-only
 * until this learns about it: visible and harmless. The old shape's failure
 * was invisible and wrong. Absent means writer because every file older than
 * the role field is one. Same rule as type's `copyCanWrite` (#588).
 */
export function copyCanWrite(collab: CollabBlock | undefined): boolean {
  if (!collab) return false
  return collab.role === undefined || collab.role === 'writer'
}

export const collabOf = (doc: DashDoc): CollabBlock | undefined =>
  (doc.collab as CollabBlock | undefined) ?? undefined

/** Owner-signed invite: a delegation keypair whose private half rides in the
 *  shared copy. Chain: owner signs `inv.${pub}.${role}.${exp||0}`; a joining
 *  device later signs its own pubkey with the invite key (`dlg.${memberPub}`).
 *  The relay verifies both signatures and never sees private material — so a
 *  blind relay still cannot certify its own key. */
export async function mintInvite(ownerPrivB64: string, role: 'writer' | 'commenter' = 'writer', exp = 0): Promise<CollabInvite> {
  const kp = await mintKeypair()
  const sig = await signText(ownerPrivB64, `inv.${kp.pub}.${role}.${exp}`)
  return { pub: kp.pub, priv: kp.priv, role, ...(exp ? { exp } : {}), sig }
}

/** This device's member identity for a doc — minted once, kept in localStorage,
 *  NEVER in the file (the file travels; a device key must not). */
export async function deviceIdentity(docId: string): Promise<{ pub: string; priv: string }> {
  const k = `bento-member-${docId}`
  try {
    const saved = lsGet(k)
    if (saved) return JSON.parse(saved) as { pub: string; priv: string }
  } catch { /* storage unavailable → ephemeral identity */ }
  const id = await mintKeypair()
  lsSet(k, JSON.stringify(id))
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
  shared?: false
  v: number
  owner: string
  ownerPriv: string
  role: 'writer'
}

/**
 * Fresh collaboration credentials, minted at DOCUMENT CREATION and switched OFF:
 * the file carries its room and keys, and contacts nobody until somebody shares
 * it (`startSharing`, the one place that turns it on). They were minted on, so
 * merely saving a workbook made every later open of it join a room on the relay.
 * A file that says `on: true`, or is older than the field, joins as it always did.
 *
 * `shared: false`: nobody has shared it. The first share gives it other keys, for good (keys.ts).
 *
 * The room id COMMITS to the owner's public key — `w` + b64url(SHA-256(pub)) —
 * so the relay pins the writer key trustlessly: a viewer holds the room id but
 * cannot substitute a key of their own. `key` is the separate symmetric READ
 * capability. Async because keypair generation is.
 */
export async function mintCollab(): Promise<CollabCreds> {
  const kp = await mintKeypair()
  const commit = new Uint8Array(await crypto.subtle.digest('SHA-256', b64u.dec(kp.pub) as BufferSource))
  return {
    room: `${syncHost()}/d/w${b64u.enc(commit)}`,
    key: mintRoomKey(),
    on: false,
    shared: false,
    v: 2,
    owner: kp.pub,
    ownerPriv: kp.priv,
    role: 'writer',
  }
}

/** dev override for the relay host (e.g. ws://localhost:8787) */
export function syncHost(): string {
  try {
    return lsGet('bento-sync-url') || DEFAULT_SYNC_HOST
  } catch {
    return DEFAULT_SYNC_HOST
  }
}

/** How long a window that may store nothing waits for what the others say, before it connects. */
const WINDOWS_ANSWER_MS = 300
export type OnlineStatus = 'connecting' | 'open' | 'closed'

/** The one stored frame that is on its way: a batch of edits, or one part of a job. */
type Outbound = { id: string; text: string; ops: Op[] | null; part: boolean }

/** Something too large for one frame, going out in parts. */
interface Job { id: string; bytes: Uint8Array; at: number; parts: number; ops: Op[] | null }
/** …and coming in. */
interface Incoming { id: string; parts: number; got: Uint8Array[]; size: number; at: number }

/** The most characters the relay takes in one frame (its MAX_FRAME). */
export const RELAY_FRAME = 1_900_000
/** The largest single edit that is sent at all, in bytes: about half of what a room may hold. */
export const MAX_EDIT = 40_000_000
/** Parts are held in memory until the last one is here: this much, from this many people. */
const MAX_INCOMING = 64_000_000
const MAX_SENDERS = 8
/** A sender who stopped half way is given up on after this long. */
const PART_WAIT_MS = 180_000
/** First byte of a part, where every other frame has `{`. */
const PART_MARK = 0x23
/** The characters a frame of `n` bytes takes: encrypted, base64, and its envelope. */
const framed = (n: number): number => Math.ceil((n + 16) * 4 / 3) + 260

let frameSeq = 0
/** Short opaque per-frame id, emitted FIRST in the envelope so the relay can
 *  recover it with a bounded regex from an OVERSIZE frame — one it refuses
 *  before parsing, since parsing an attacker-sized string is a CPU abuse
 *  vector. */
const nextFrameId = (): string => `f${(++frameSeq).toString(36)}${Math.random().toString(36).slice(2, 6)}`

type RefusedEnv = {
  code?: string
  /** our frame id, echoed back — authoritative when present */
  k?: string
  max?: number
  got?: number
  bytes?: number
  retryInMs?: number
}

export class OnlineTransport implements Transport {
  readonly kind = 'online'
  status: OnlineStatus = 'connecting'
  onStatus: ((s: OnlineStatus) => void) | null = null
  private ws: WebSocket | null = null
  private key: CryptoKey | null = null
  /** writer signing key — null for readers (they decrypt but cannot author) */
  private signKey: CryptoKey | null = null
  /**
   * Edits waiting to go out, in order, once each. ONE stored frame is on its way
   * at a time: the next goes when this one is acked, so an ack can only mean this
   * frame, and edits made meanwhile share the next. The session's log holds every
   * one of them until it is delivered, so nothing here is the only copy.
   * (kernel/src/sync/online.ts sends the same way.)
   */
  private edits = new Map<string, Op>()
  private head: { a: string; pv?: number } = { a: '' }
  /** whole snapshots a peer must have, too large for one frame */
  private large: Frame[] = []
  private job: Job | null = null
  private incoming = new Map<string, Incoming>()
  private inFlight: Outbound | null = null
  private building = false
  private nextAt = 0
  private pumpTimer: ReturnType<typeof setTimeout> | null = null
  private ackTimer: ReturnType<typeof setTimeout> | null = null
  private stalls = 0
  /** what this relay takes in one frame, and how much goes in one when there is a choice */
  private relayMax = RELAY_FRAME
  private static readonly EDIT_FRAME = 500_000
  private static readonly PART_FRAME = 900_000
  /** The relay takes 200 frames (it drops the rest without a reply) and 8 MiB per
   *  10 s from one connection, and presence counts too. This leaves it a third. */
  private static readonly GAP_MS = 75
  /** the room refuses to store: when it is asked again first, and at most how long after the last time */
  static REFUSED_MS = 10_000
  static REFUSED_MAX_MS = 60_000
  private static readonly CHARS_PER_MS = 600
  /** how long an ack may take, plus a millisecond for each 20 characters */
  private static readonly ACK_WAIT_MS = 20_000
  private static readonly MAX_STALLS = 3
  private paused = false
  private pauseTimer: ReturnType<typeof setTimeout> | null = null
  private closed = false
  private backoff = 800
  private url = ''
  // Heartbeat: ping the relay (which auto-responds "pong" without waking the
  // Durable Object) so idle connections stay alive; if a pong does not come
  // back before the next tick the socket is treated as dead and reconnected,
  // rather than waiting out a TCP timeout that can take minutes.
  private pingTimer: ReturnType<typeof setInterval> | null = null
  private awaitingPong = false
  private static readonly PING_MS = 25_000
  /** the key THIS socket signs with — used to recognise our own revocation */
  myPub: string | null = null
  /**
   * Replay bookmark — MEMORY ONLY, deliberately: it is valid only alongside
   * the in-memory CRDT state it was earned with. A fresh join replays from the
   * room's snapshot (or 0); reconnects of THIS session resume from here.
   */
  private seq = 0
  private docId = ''
  private inReplay = true
  private wasReady = false
  private snapInFlight = false
  /** a snapshot that did not fit: not built again before the room is here */
  private snapNotBefore = 0
  private snapNext = false
  private inbound: Promise<unknown> = Promise.resolve()
  private replaySeen = new Set<string>()
  private onFrame: (f: Frame) => void
  private hooks: {
    onSnap: (doc: DashDoc, state: SyncStateJSON) => void
    /** null: this copy waits for a whole sheet, so its state must not take the place of the edits that hold it */
    getSnapshot: () => { doc: DashDoc; state: SyncStateJSON } | null
    onOpen: () => void
    /** `whole`: the replay was of all the room holds: the first here, or a room
     *  that forgot everything (it expires when idle) */
    onReady: (seen: Set<string>, seq: number, whole: boolean) => boolean
    /** the relay has these edits */
    onDelivered?: (ops: Op[]) => 'now' | 'soon' | void
    onRefused?: (code: RefusalCode, ops: Op[] | null) => void
    /** access to this room was reset in this browser: no connection was tried */
    onOldKeys?: () => void
    /** the owner removed this key (an invite's, or one device's) */
    onRevoked?: (pub: string) => void
  }
  /** was there ever a connection? */
  begun = false
  private auth?: AuthSpec
  private keyB64: string

  // NB: fields are declared and assigned explicitly rather than through
  // constructor parameter properties — the node type-stripping loader that
  // runs scripts/test-dash-sync.ts rejects that syntax outright.
  constructor(
    room: string,
    keyB64: string,
    docId: string,
    onFrame: (f: Frame) => void,
    hooks: OnlineTransport['hooks'],
    auth?: AuthSpec,
  ) {
    this.keyB64 = keyB64
    this.docId = docId
    this.onFrame = onFrame
    this.hooks = hooks
    this.auth = auth
    globalThis.addEventListener?.('online', this.onNet)
    this.writeReadyP = new Promise<void>((r) => { this.resolveWriteReady = r })
    void this.init(room)
  }

  /** Credentials a blob layer would need: the relay origin, room name, the
   *  possession-proof token, and the raw room key. dash does not offload
   *  assets yet; the accessor exists so that layer needs no transport change.
   *  `tok` is the write ticket when this socket proved its key, else the read
   *  token — the same rule as the kernel transport, so the day dash offloads
   *  assets it inherits the ticketed path without a wire change. */
  blobCreds(): { base: string; room: string; tok: string; rawKey: Uint8Array } | null {
    if (!this.roomName || !this.tokValue) return null
    return {
      base: this.originValue,
      room: this.roomName,
      tok: this.writeTicket || this.tokValue,
      rawKey: b64u.dec(this.keyB64),
    }
  }
  /** Resolves once uploads may proceed: the ticket arrived, or `ready` came
   *  without a challenge (older relay, or we are a reader). Mirrors the kernel. */
  writeReady(): Promise<void> {
    return this.writeReadyP
  }
  private writeReadyP: Promise<void>
  private resolveWriteReady: () => void = () => {}
  private roomName = ''
  private tokValue = ''
  private originValue = ''
  /** relay-issued blob write ticket; null until a PROVEN socket is handed one */
  private writeTicket: string | null = null
  /** `w`-room: the relay's stamps mean something; unstamped content frames are
   *  refused. Legacy `r` rooms sign nothing and stay on the older trust model. */
  private signedRoom = false

  private async init(room: string) {
    const raw = b64u.dec(this.keyB64)
    this.key = await crypto.subtle.importKey('raw', raw as BufferSource, 'AES-GCM', false, ['encrypt', 'decrypt'])
    const tokDigest = new Uint8Array(await crypto.subtle.digest('SHA-256', raw as BufferSource))
    const tok = b64u.enc(tokDigest.slice(0, 18))
    try {
      const u = new URL(room.replace(/^ws/, 'http'))
      this.originValue = u.origin
      this.roomName = u.pathname.replace(/^\/d\//, '')
      this.tokValue = tok
      this.signedRoom = this.roomName[0] === 'w'
    } catch { /* malformed room url — blobs simply stay unavailable */ }
    // Writers sign op frames; readers omit auth and the relay drops their
    // writes. Two writer shapes: DIRECT (the presented key hash-matches the
    // room commitment — the owner, or a legacy shared-writer copy) and CHAIN
    // (a member: this device's key, plus the owner-signed invite and the
    // invite-signed delegation of the device key — verified by the relay).
    const a = this.auth
    if (a?.kind === 'direct') {
      if (a.priv) { try { this.signKey = await importSignKey(a.priv) } catch { this.signKey = null } }
      this.myPub = a.pub
      // bt=1: we understand the blob write ticket. The relay only starts
      // REQUIRING it for uploads once a PROVEN writer has said so — the kernel
      // transport sends it too; the two clients must spell the wire the same
      // (scripts/test-relay-protocol.ts).
      this.url = `${room}?tok=${tok}&bt=1&w=${a.pub}`
    } else if (a?.kind === 'chain') {
      const id = await deviceIdentity(this.docId)
      try { this.signKey = await importSignKey(id.priv) } catch { this.signKey = null }
      this.myPub = id.pub
      const iv = a.invite
      const dg = await signText(iv.priv, `dlg.${id.pub}`)
      this.url = `${room}?tok=${tok}&bt=1&w=${id.pub}&o=${a.owner}` +
        `&ivp=${iv.pub}&ivr=${iv.role}&ive=${iv.exp ?? 0}&ivs=${iv.sig}&dg=${dg}`
    } else {
      this.url = `${room}?tok=${tok}`
    }
    // Was access reset? Where the browser stores nothing only the windows that know can say so, and they answer this one's
    // hello (as the kernel's).
    if (!stores()) await new Promise((r) => setTimeout(r, WINDOWS_ANSWER_MS))
    if (!this.ws) this.connect() // (offline mode switched off meanwhile connects too)
  }

  private setStatus(s: OnlineStatus) {
    this.status = s
    this.onStatus?.(s)
  }

  private retryTimer: ReturnType<typeof setTimeout> | null = null
  /** ends this connection now, as a lost one; null while there is none */
  private hangUp: (() => void) | null = null
  /** Offline mode was switched, here or in another tab. On: hang up at once, so that nobody is told they
   *  are live meanwhile. Off: connect again. */
  private readonly unSwitch = onOfflineSwitch((offline) => {
    if (this.closed) return
    if (offline) { this.hangUp?.(); this.setStatus('closed') }
    else if (!this.ws && this.url) { this.backoff = 800; this.connect() }
  })
  /** The browser says the network is back: no need to sit out the pause before the next try, which may be 30 s. Only
   *  such a pause is cut short: before the first try the other windows may still be asked whether access was reset. */
  private readonly onNet = (): void => { if (this.retryTimer) { this.backoff = 800; this.connect() } }
  private unhear(): void { this.unSwitch(); globalThis.removeEventListener?.('online', this.onNet) }

  private connect() {
    if (this.retryTimer) { clearTimeout(this.retryTimer); this.retryTimer = null }
    if (this.closed) return
    if (wasReset(this.url)) { this.closed = true; this.unhear(); this.setStatus('closed'); this.hooks.onOldKeys?.(); return }
    // (nothing is connecting, and nothing tries, until the switch is off again)
    if (offlineEnabled()) { this.setStatus('closed'); return }
    this.setStatus('connecting')
    let ws: WebSocket
    try {
      ws = netWebSocket(`${this.url}&since=${this.seq}`)
    } catch {
      this.retry()
      return
    }
    this.ws = ws
    this.begun = true
    ws.onopen = () => {
      this.backoff = 800
      this.inReplay = true
      this.replaySeen = new Set()
      // Acks do not survive the socket: whether an un-acked frame landed is
      // unknowable now. The session sends what the room lacks at `ready`.
      this.stopAckWait()
      if (this.pauseTimer) { clearTimeout(this.pauseTimer); this.pauseTimer = null }
      this.paused = false
      this.inFlight = null
      if (this.job && !this.job.ops) this.job.at = 0; else this.job = null
      this.edits.clear()
      this.setStatus('open')
      this.startHeartbeat(ws)
      this.hooks.onOpen()
    }
    ws.onmessage = (ev) => {
      const data = String(ev.data)
      if (data === 'pong') { this.awaitingPong = false; return }
      // IN ORDER: decrypting is asynchronous and a small frame overtakes a large
      // one, so `ready` was handled before the snapshot it follows, and a
      // snapshot could claim to cover edits this copy had not applied yet.
      this.inbound = this.inbound.then(() => this.onEnvelope(data, ws)).catch(() => {})
    }
    const drop = () => {
      if (this.ws !== ws) return
      this.stopHeartbeat()
      this.ws = null
      this.hangUp = null
      this.setStatus('closed')
      this.retry()
    }
    this.hangUp = () => { try { ws.close() } catch { /* already gone */ } drop() }
    ws.onclose = drop
    ws.onerror = drop
  }

  private startHeartbeat(ws: WebSocket) {
    this.stopHeartbeat()
    this.awaitingPong = false
    this.pingTimer = setInterval(() => {
      if (this.ws !== ws || ws.readyState !== WebSocket.OPEN) return
      if (this.awaitingPong) {
        // no pong since the last ping → the socket is half-open; force a close
        // so onclose fires and we reconnect, rather than hanging silently
        try { ws.close() } catch { /* already gone */ }
        return
      }
      this.awaitingPong = true
      try { ws.send('ping') } catch { /* send failed → onclose handles it */ }
    }, OnlineTransport.PING_MS)
  }

  private stopHeartbeat() {
    if (this.pingTimer) { clearInterval(this.pingTimer); this.pingTimer = null }
    this.awaitingPong = false
  }

  private retry() {
    if (this.closed || offlineEnabled()) return
    if (this.retryTimer) clearTimeout(this.retryTimer)
    this.retryTimer = setTimeout(() => this.connect(), this.backoff)
    this.backoff = Math.min(this.backoff * 1.8, 30000)
  }

  /**
   * The relay refused a frame. Handling this is not optional politeness: when
   * the relay dropped oversize/over-quota frames SILENTLY, the sender got no
   * ack, the peer stayed behind, its catch-up asked for the very same op, and
   * the sender re-sent the identical doomed frame forever.
   */
  private handleRefusal(env: RefusedEnv) {
    if ((env.code as string) === 'snap-ahead') {
      // the relay refused a snapshot claiming a seq it has not reached — nothing
      // lost, the log is intact; loud because this copy's counter drifted
      console.warn('[bento-sync] relay refused a snapshot ahead of the room’s seq — nothing lost', env)
      return
    }
    const out = this.inFlight
    // named, or the only stored frame there is; a refused snapshot carries no name
    const mine = out && (env.k ? env.k === out.id : env.code !== 'too-large' || env.got === out.text.length) ? out : null
    if (env.code === 'rate-limited') {
      this.pause(typeof env.retryInMs === 'number' ? env.retryInMs : 10_000, env.k ? mine : out)
      return
    }
    console.warn(`[bento-sync] relay refused a frame (${env.code})`, env)
    if (!mine) return
    if (env.code === 'too-large') {
      // a relay with a smaller limit than ours: the same again, in smaller pieces
      const max = typeof env.max === 'number' && env.max > 0 ? env.max : mine.text.length >> 1
      this.relayMax = Math.min(this.relayMax, max, mine.text.length - 1)
      this.stopAckWait()
      this.inFlight = null
      if (this.job) { this.job = { ...this.job, id: nextFrameId(), at: 0, parts: 0 } }
      else this.edits = new Map([...mine.ops!.map((o) => [`${o.a}:${o.s}`, o] as const), ...this.edits])
      if (this.partSize() >= 1000) { this.pump(); return }
      const ops = this.job ? this.job.ops : mine.ops // nothing goes through this relay
      this.giveUp(ops)
      return
    }
    // room-full, storage-failed, or a code from a newer relay: it may take the
    // same frame later, so nothing is given up and it is tried again: soon, then less and less often.
    this.pause(Math.min(OnlineTransport.REFUSED_MS * 2 ** this.refusals++, OnlineTransport.REFUSED_MAX_MS), mine)
    if (env.code === 'room-full' || env.code === 'storage-failed') this.hooks.onRefused?.(env.code, null)
  }

  /** Edits no frame of this relay's can carry: the session tells its author. */
  private giveUp(ops: Op[] | null) {
    this.job = null
    for (const o of ops ?? []) this.edits.delete(`${o.a}:${o.s}`)
    this.hooks.onRefused?.('too-large', ops)
    this.pump()
  }

  private refusals = 0
  /** Hold everything for a while, then send `again` once more: it did not land. */
  private pause(ms: number, again: Outbound | null) {
    this.paused = true
    this.stopAckWait()
    if (this.pauseTimer) clearTimeout(this.pauseTimer)
    this.pauseTimer = setTimeout(() => {
      this.pauseTimer = null
      this.paused = false
      if (again && again === this.inFlight) this.put(again)
      else if (this.inFlight) this.waitForAck(this.inFlight)
      this.pump()
    }, Math.min(Math.max(ms, Math.min(1000, OnlineTransport.REFUSED_MS)), 60_000))
  }

  private stopAckWait() {
    if (this.ackTimer) { clearTimeout(this.ackTimer); this.ackTimer = null }
  }
  private waitForAck(out: Outbound) {
    this.stopAckWait()
    this.ackTimer = setTimeout(() => this.stall(), OnlineTransport.ACK_WAIT_MS + out.text.length / 20)
  }

  /** No ack: the relay dropped the frame, or the connection is dead. A new
   *  connection sends what the room lacks, and no late ack can be mistaken for
   *  another frame's. After a few in a row, wait for the next reconnect. */
  private stall() {
    this.stopAckWait()
    if (this.stalls++ < OnlineTransport.MAX_STALLS) this.ws?.close()
  }

  private put(out: Outbound) {
    this.inFlight = out
    this.nextAt = Date.now() + Math.max(OnlineTransport.GAP_MS, out.text.length / OnlineTransport.CHARS_PER_MS)
    this.waitForAck(out)
    try { this.ws!.send(out.text) } catch { /* onclose reconnects, and `ready` sends it again */ }
  }

  /** bytes of a large edit that go in one part */
  private partSize(): number {
    const max = Math.min(this.relayMax, OnlineTransport.PART_FRAME)
    return Math.floor((max - 260) * 3 / 4) - 16 - 120 // …and the part's own header
  }

  /** Send the next stored frame, if nothing is in its way. */
  private pump() {
    const ws = this.ws
    if (this.closed || this.building || this.inFlight || this.paused || this.inReplay || this.pumpTimer) return
    if (!this.key || ws?.readyState !== WebSocket.OPEN) return
    if (this.signedRoom && !this.signKey) { this.edits.clear(); this.large = []; return } // a reader: the relay takes nothing from it
    if (!this.job && !this.edits.size && !this.large.length) return
    const wait = this.nextAt - Date.now()
    if (wait > 0) {
      this.pumpTimer = setTimeout(() => { this.pumpTimer = null; this.pump() }, wait)
      return
    }
    this.building = true
    void this.build().catch(() => null).then((out) => {
      this.building = false
      if (!out) { if (this.job || this.edits.size || this.large.length) { this.nextAt = Date.now() + 1000; this.pump() } return }
      // anything that changed meanwhile starts over: nothing has left `edits` yet
      if (this.ws !== ws || this.paused || this.inReplay || this.closed) { this.pump(); return }
      if (out === 'again') { this.pump(); return }
      for (const o of out.ops ?? []) this.edits.delete(`${o.a}:${o.s}`)
      this.put(out)
    })
  }

  private async build(): Promise<Outbound | 'again' | null> {
    const utf8 = (x: unknown) => new TextEncoder().encode(JSON.stringify(x))
    if (!this.job && this.edits.size) {
      // as many edits as fit one frame comfortably; one that does not goes alone
      const ops: Op[] = []
      const most = Math.min(this.relayMax, OnlineTransport.EDIT_FRAME)
      let size = 0
      for (const op of this.edits.values()) {
        const n = utf8(op).length + 1
        if (ops.length && framed(size + n + 80) > most) break
        ops.push(op)
        size += n
      }
      const bytes = utf8({ t: 'ops', ...this.head, ops })
      if (framed(bytes.length) <= this.relayMax) return this.seal(bytes, ops, false)
      if (bytes.length > MAX_EDIT) { this.giveUp(ops); return 'again' }
      for (const o of ops) this.edits.delete(`${o.a}:${o.s}`)
      this.job = { id: nextFrameId(), bytes, at: 0, parts: 0, ops }
    }
    if (!this.job) {
      const bytes = utf8(this.large.shift())
      if (bytes.length > MAX_EDIT) return 'again'
      this.job = { id: nextFrameId(), bytes, at: 0, parts: 0, ops: null }
    }
    const job = this.job, step = this.partSize()
    job.parts ||= Math.ceil(job.bytes.length / step)
    const head = new TextEncoder().encode(`#${JSON.stringify({ a: this.head.a, id: job.id, i: job.at, n: job.parts, pv: this.head.pv })}\n`)
    const body = job.bytes.subarray(job.at * step, (job.at + 1) * step)
    const bytes = new Uint8Array(head.length + body.length)
    bytes.set(head); bytes.set(body, head.length)
    return this.seal(bytes, null, true)
  }

  private async seal(bytes: Uint8Array, ops: Op[] | null, part: boolean): Promise<Outbound | null> {
    const enc = await this.encrypt(bytes)
    if (!enc) return null
    const id = nextFrameId()
    const env: Record<string, unknown> = { k: id, p: 1, ...enc }
    // sign the CIPHERTEXT so the relay verifies authorship while blind
    if (this.signKey) env.g = await signFrame(this.signKey, enc.i, enc.d)
    return { id, text: JSON.stringify(env), ops, part }
  }

  private acked() {
    const out = this.inFlight
    this.stopAckWait()
    this.inFlight = null
    this.stalls = 0
    this.refusals = 0
    if (!out) return
    if (out.ops) this.snapSoon(this.hooks.onDelivered?.(out.ops))
    if (out.part && this.job && ++this.job.at >= this.job.parts) {
      if (this.job.ops) this.snapSoon(this.hooks.onDelivered?.(this.job.ops))
      else this.snapNext = true // the room can have it as its snapshot now
      this.job = null
    }
  }

  /**
   * One part of something too large for a frame: `#{a,id,i,n}\n` and the bytes.
   * Parts of one thing arrive in order, so one that does not continue what is
   * held here means a piece was lost: it is dropped, and the sender sends the
   * whole again when it learns that this copy, or the room, lacks it.
   */
  private takePart(pt: Uint8Array): Uint8Array | null {
    const nl = pt.indexOf(10)
    if (nl < 0 || nl > 400) return null
    const h = JSON.parse(new TextDecoder().decode(pt.subarray(1, nl))) as { a?: unknown; id?: unknown; i?: unknown; n?: unknown }
    if (!isActor(h.a) || typeof h.id !== 'string' || !Number.isInteger(h.i) || !Number.isInteger(h.n)) return null
    const a = h.a as string, i = h.i as number, n = h.n as number, body = pt.slice(nl + 1)
    if (i < 0 || i >= n || n > 100_000) return null
    let x = this.incoming.get(a)
    if (i === 0) {
      if (!x && this.incoming.size >= MAX_SENDERS) this.incoming.delete(this.incoming.keys().next().value!)
      x = { id: h.id, parts: n, got: [], size: 0, at: 0 }
      this.incoming.set(a, x)
    }
    if (!x || x.id !== h.id || x.parts !== n || x.got.length !== i || x.size + body.length > MAX_INCOMING) { this.incoming.delete(a); return null }
    x.got.push(body); x.size += body.length; x.at = Date.now()
    if (x.got.length < n) return null
    this.incoming.delete(a)
    const all = new Uint8Array(x.size)
    let at = 0
    for (const b of x.got) { all.set(b, at); at += b.length }
    return all
  }

  /** Is something half here, or half sent? A snapshot now would let the relay
   *  delete the first parts of an edit the snapshot does not hold. */
  private halfWay(): boolean {
    for (const [a, x] of this.incoming) if (Date.now() - x.at > PART_WAIT_MS) this.incoming.delete(a)
    return this.incoming.size > 0 || !!this.job
  }

  private async onEnvelope(text: string, ws: WebSocket | null = this.ws) {
    let env: {
      i?: string; d?: string; q?: number; snap?: number; ctl?: string; p?: string
      /** the writer signature the relay VERIFIED before fanning this out */
      g?: string
      /** blob write ticket — only ever sent to a socket that proved its key */
      wt?: string
      /** possession nonce on `ready`: sign it to prove the `?w=` key is ours */
      c?: string
    } & RefusedEnv
    try {
      env = JSON.parse(text)
    } catch {
      return
    }
    // the owner revoked a key; if it is OURS, stand down for good (the relay
    // refuses our reconnects anyway — don't retry into a wall of 403s)
    if (env.ctl === 'revoked') {
      if (typeof env.p === 'string') this.hooks.onRevoked?.(env.p)
      if (env.p && env.p === this.myPub) {
        console.info('[bento-sync] this copy’s access was revoked by the owner')
        this.close()
        return
      }
      // a removal re-mints the room's blob ticket; the relay sends the
      // replacement to PROVEN sockets only
      if (typeof env.wt === 'string') this.writeTicket = env.wt
      return
    }
    // The ticket arrives on its own frame, after `prove` — never on `ready`.
    // See the kernel transport for why a hash-match on ?w= is not possession.
    if (env.ctl === 'wt') {
      if (typeof env.wt === 'string') this.writeTicket = env.wt
      this.resolveWriteReady()
      return
    }
    if (env.ctl && ws !== this.ws) return // from a connection that is gone
    if (env.ctl === 'refused') {
      this.handleRefusal(env)
      return
    }
    if (env.ctl === 'ack' || env.ctl === 'ready') {
      if (env.ctl === 'ack') this.acked()
      const reset = env.ctl === 'ready' && typeof env.q === 'number' && env.q < this.seq
      if (reset) this.seq = env.q!
      if (typeof env.q === 'number') {
        if (env.q > this.seq) this.seq = env.q
        if (this.snapNext) { this.snapNext = false; void this.uploadSnapshot(env.q) } else this.maybeSnapshot(env.q)
      }
      if (env.ctl === 'ready') {
        // `c` is the relay's possession challenge. Answer it and the ticket
        // follows on its own `wt` frame; no `c` = older relay or a reader, and
        // uploads take the room token, so writes are released now.
        if (typeof env.c === 'string' && this.signKey && this.roomName) {
          void this.prove(env.c)
        } else {
          this.resolveWriteReady()
        }
        this.inReplay = false
        const wantSnap = this.hooks.onReady(this.replaySeen, env.q ?? 0, reset || !this.wasReady)
        this.wasReady = true
        this.replaySeen = new Set()
        // fresh rooms and just-merged forks get a snapshot immediately so late
        // joiners converge without needing the full op log
        if (wantSnap || env.q === 0) void this.uploadSnapshot(env.q ?? 0)
      }
      this.pump()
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
      let bytes: Uint8Array | null = new Uint8Array(pt)
      if (bytes[0] === PART_MARK) {
        if (typeof env.q === 'number' && env.q > this.seq) this.seq = env.q
        bytes = this.vouched(env) && !this.closed ? this.takePart(bytes) : null
        if (!bytes) return
      }
      payload = JSON.parse(new TextDecoder().decode(bytes))
    } catch {
      return // wrong key / corrupted — ignore
    }
    // hung up while it was being decrypted: another workbook may be open now
    if (this.closed) return
    if (typeof env.q === 'number' && env.q > this.seq) this.seq = env.q
    if (env.snap === 1) {
      if (!this.vouched(env)) return
      const s = payload as { doc: DashDoc; state: SyncStateJSON }
      if (s && s.doc && s.state) this.hooks.onSnap(s.doc, s.state)
      return
    }
    const frame = payload as Frame
    // Decrypting proves the sender holds the READ key, which every copy does.
    // Authorship is the relay's to vouch for; refuse content frames without
    // its stamp. Same rule and same reasons as the kernel transport.
    if ((frame.t === 'ops' || frame.t === 'snap' || frame.t === 'give') && !this.vouched(env)) return
    if (this.inReplay && frame.t === 'ops') {
      for (const op of frame.ops) this.replaySeen.add(`${op.a}:${op.s}`)
    }
    this.onFrame(frame)
  }

  /** In a signed room the relay stamps exactly what it checked: `q` on a
   *  persisted frame, an echoed `g` on a verified ephemeral one. Unstamped
   *  content-bearing frames came from someone with the room key and nothing
   *  more. Legacy `r` rooms have no signatures to check. */
  private vouched(env: { q?: number; g?: string }): boolean {
    return !this.signedRoom || typeof env.q === 'number' || typeof env.g === 'string'
  }

  /** Answer the relay's possession challenge: `prove.<nonce>.<room>` signed
   *  with the key presented as `?w=`. Room name in the text → no cross-room
   *  replay; nonce single-use → no same-room replay. */
  private async prove(nonce: string) {
    if (!this.signKey || !this.ws) return
    try {
      const g = await signWith(this.signKey, `prove.${nonce}.${this.roomName}`)
      this.ws.send(JSON.stringify({ ctl: 'prove', g }))
    } catch {
      this.resolveWriteReady()
    }
  }

  /** A new snapshot now, or, when there was one just before, a little later for all that has come meanwhile. */
  private snapSoon(when: 'now' | 'soon' | void) {
    if (!when) return
    const wait = when === 'now' ? 0 : this.soonAt + SNAP_GATHER_MS - Date.now()
    if (wait <= 0) { this.soonAt = Date.now(); this.snapNext = true; return }
    this.snapLater(wait)
  }
  private snapLater(wait: number) {
    this.soonTimer ??= setTimeout(() => {
      this.soonTimer = null
      this.soonAt = Date.now()
      // (after what is being read: a snapshot says up to which edit it goes)
      this.inbound = this.inbound.then(() => { if (this.closed) return; if (this.snapInFlight || this.halfWay()) this.snapNext = true; else void this.uploadSnapshot(this.seq) })
    }, wait)
  }
  private soonAt = 0
  private soonTimer: ReturnType<typeof setTimeout> | null = null

  /** every SNAP_EVERY persisted ops, upload a fresh encrypted snapshot */
  private maybeSnapshot(q: number) {
    if (q === 0 || q % SNAP_EVERY !== 0 || q < this.snapNotBefore) return
    void this.uploadSnapshot(q)
  }

  /**
   * Encrypt + store the current (doc, state) as the room's snapshot.
   *
   * One frame is all the relay takes, so a large workbook has none: the room then
   * keeps every edit instead.
   */
  async uploadSnapshot(q: number) {
    if (this.snapInFlight || this.halfWay()) return
    this.snapInFlight = true
    try {
      const snap = this.hooks.getSnapshot()
      if (!snap) { this.snapLater(SNAP_GATHER_MS); return }
      const text = await this.encrypt(new TextEncoder().encode(JSON.stringify(snap)))
      if (!text) return
      if (text.d.length + 260 > this.relayMax) {
        this.snapNotBefore = q + 20 * SNAP_EVERY
        return
      }
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        const env: Record<string, unknown> = { snap: 1, q, i: text.i, d: text.d }
        if (this.signKey) env.g = await signFrame(this.signKey, text.i, text.d)
        this.ws?.send(JSON.stringify(env))
      }
    } finally {
      this.snapInFlight = false
    }
  }

  private async encrypt(plain: Uint8Array): Promise<{ i: string; d: string } | null> {
    if (!this.key) return null
    const iv = new Uint8Array(12)
    crypto.getRandomValues(iv)
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv as BufferSource }, this.key, plain as BufferSource)
    return { i: b64u.enc(iv), d: b64u.enc(new Uint8Array(ct)) }
  }

  send(frame: Frame, must: boolean | 'fits' = false) {
    this.head = { a: frame.a, pv: frame.pv }
    if (frame.t === 'ops') {
      for (const o of frame.ops) this.edits.set(`${o.a}:${o.s}`, o)
      this.pump()
      return
    }
    // Everything else is about NOW: presence, a greeting, a question. Nothing is
    // kept for later, and `ready` asks and greets again.
    if (this.paused || this.ws?.readyState !== WebSocket.OPEN) return
    void (async () => {
      // STORED, whatever its size: the room itself is what lacks this, and it drops
      // a snapshot that claims no more than the one it has.
      if (must === true) { this.large = [frame]; this.pump(); return }
      const bytes = new TextEncoder().encode(JSON.stringify(frame))
      if (framed(bytes.length) > this.relayMax) { if (must) { this.large = [frame]; this.pump() } return }
      const enc = await this.encrypt(bytes)
      if (!enc) return
      // the fork snapshot is ephemeral but replaces what every peer holds; sign
      // it so the relay can vouch for it (peers refuse an unstamped one)
      const g = (frame.t === 'snap' || frame.t === 'give') && this.signKey ? { g: await signFrame(this.signKey, enc.i, enc.d) } : {}
      try { if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify({ k: nextFrameId(), ...enc, ...g })) } catch { /* reconnects */ }
    })()
  }

  close() {
    this.closed = true
    this.unhear()
    this.hangUp = null
    if (this.soonTimer) { clearTimeout(this.soonTimer); this.soonTimer = null }
    if (this.retryTimer) { clearTimeout(this.retryTimer); this.retryTimer = null }
    if (this.pauseTimer) { clearTimeout(this.pauseTimer); this.pauseTimer = null }
    if (this.pumpTimer) { clearTimeout(this.pumpTimer); this.pumpTimer = null }
    this.stopAckWait()
    this.incoming.clear()
    this.stopHeartbeat()
    this.ws?.close()
    this.ws = null
    this.setStatus('closed')
  }

  /** OWNER action: revoke one member key (or an invite key — cutting off every
   *  copy descended from that invite). Signed `rev.${pub}`; the relay stores
   *  it, drops that key's future writes/joins, and fans out a `revoked` note. */
  async revokeKey(pub: string, ownerPub: string, ownerPriv: string): Promise<boolean> {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false
    const g = await signText(ownerPriv, `rev.${pub}`)
    this.ws.send(JSON.stringify({ ctl: 'revoke', p: pub, o: ownerPub, g }))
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

/** does this document want its relay connected? (absent `on` = true) */
export function sharingOn(store: Store): boolean {
  const c = collabOf(store.doc)
  return !!c?.room && !!c.key && c.on !== false
}

function transportFor(session: SyncSession, collab: CollabBlock, docId: string, onFrame: (f: Frame) => void): OnlineTransport {
  let auth: AuthSpec | undefined
  if (copyCanWrite(collab)) {
    if (collab.v === 2 && collab.owner && collab.ownerPriv) {
      auth = { kind: 'direct', pub: collab.owner, priv: collab.ownerPriv }
    } else if (collab.v === 2 && collab.owner && collab.invite) {
      auth = { kind: 'chain', owner: collab.owner, invite: collab.invite, docId }
    } else if (collab.writerPub) {
      auth = { kind: 'direct', pub: collab.writerPub, priv: collab.writerPriv }
    }
  }
  return new OnlineTransport(collab.room, collab.key, docId, onFrame, {
    onSnap: (doc, state) => session.applySnapshot(doc, state, true),
    getSnapshot: () => (session.waitsForSheet ? null : session.snapshot()),
    onOpen: () => session.announce(),
    onReady: (seen, _q, whole) => session.onRelayReady(seen, whole),
    onDelivered: (ops) => session.delivered(ops),
    onRefused: (code, ops) => session.refused(code, ops),
    onOldKeys: () => session.staysOff(),
    onRevoked: (pub) => session.noteRevoked(pub),
  }, auth)
}

/** A connection of its own, as `joinFromDoc` makes it, for a rig that runs
 *  several windows in one process (scripts/lib/dash-live-room.ts). */
export function connect(session: SyncSession, store: Store): OnlineTransport {
  return session.addTransport((docId, onFrame) => transportFor(session, collabOf(store.doc)!, docId, onFrame)) as OnlineTransport
}

/** connect the session to the relay in doc.collab (no-op unless sharing is on) */
export function joinFromDoc(session: SyncSession, store: Store): OnlineTransport | null {
  if (offlineEnabled()) return null // the hard no-network switch wins over everything
  if (active) return active
  if (!sharingOn(store) || session.staysOff()) return null
  session.addTransport((docId, onFrame) => {
    // re-invoked whenever the session re-keys (doc replaced): consult the
    // CURRENT document — its collab config may differ or be off
    const collab = collabOf(store.doc)
    if (!collab?.room || !collab.key || collab.on === false || store.doc.docId !== docId || hasOldKeys(collab)) {
      active = null
      if (hasOldKeys(collab)) queueMicrotask(() => session.staysOff())
      return new NullTransport()
    }
    active?.close()
    active = transportFor(session, collab, docId, onFrame)
    return active
  })
  return active
}

/** Was access to this copy's room reset from this browser? Then it stays off. Reset access gives this copy keys of its own. */
export const resetHere = (store: Store): boolean => hasOldKeys(collabOf(store.doc))

/** Has nobody shared this workbook yet? (One that is off for another reason was, and copies may be out there.) */
export const neverShared = (store: Store): boolean => neverSharedYet(collabOf(store.doc))

/** flip sharing on and connect — the "Start live session" action. The one place where a workbook is shared for the
 *  first time, and gets its keys then (the kernel's `nextKeys`). Every share route comes through here BEFORE it
 *  writes a copy, and reads `doc.collab` again afterwards. */
export async function startSharing(session: SyncSession, store: Store): Promise<OnlineTransport | null> {
  if (offlineEnabled()) return null
  if (!store.doc.collab) {
    const creds = await mintCollab()
    store.doc.collab ??= creds // the session may have minted while we did
  }
  const { docId } = store.doc
  let next: NextKeys | null = null, first = false
  for (;;) {
    const old = collabOf(store.doc)
    next = await nextKeys(old)
    // another workbook was opened, or offline mode switched on: nobody shared that
    if (store.doc.docId !== docId || offlineEnabled()) return null
    const c = collabOf(store.doc)
    if (!c) return null
    first = !!next && neverShared(store) && c.room === next.sealed.room
    // (loaded again meanwhile, never shared and with other keys: those are not its keys either)
    if (first || c === old || !neverShared(store) || !c.ownerPriv) break
  }
  if (session.staysOff()) return null // nothing is switched on, and no copy may be written
  if (first) session.takeKeys(next!)
  const collab = collabOf(store.doc)!
  const was = collab.on, never = first || neverShared(store) || session.firstTime // (`keepBack` asks besides whether it was live here)
  collab.on = true
  delete collab.shared
  if (was !== true) session.keepBack(never)
  // the file has to learn it is shared, or a copy saved from it never joins. Until it is written, closing asks.
  if (was !== true) store.markUnsaved()
  session.enableSharing()
  if (was !== true) session.announceSharing(collab.room)
  return active ?? joinFromDoc(session, store)
}

/**
 * Offline-mode disconnect: drop the relay WITHOUT touching doc.collab.on — the
 * document's sharing intent is unchanged; this viewer just will not network.
 */
export function disconnectOnline(session: SyncSession) {
  if (active) {
    session.removeTransport(active)
    active = null
  }
}

/** flip sharing off and disconnect. Credentials stay — copies saved during the
 *  session can rejoin if sharing is turned back on. */
export function stopSharing(session: SyncSession, store: Store) {
  session.declineSharing()
  switchOff(session, store)
}

/** Off and disconnected, without a person having said so here. `dirty`: the file has to learn it. */
export function switchOff(session: SyncSession, store: Store, dirty = true) {
  if (active) {
    session.removeTransport(active)
    active = null
  }
  const c = collabOf(store.doc)
  if (c && c.on !== false) { c.on = false; delete c.shared; if (dirty) store.markUnsaved() }
}

/** revocation: mint a fresh room + key. Every previously sent copy loses
 *  access; only copies saved AFTER this can join future sessions. */
export async function rotateKeys(session: SyncSession, store: Store) {
  // New keys are not a decision to share, or to stop: a workbook that was
  // shared stays so under its new room, and one that was not stays off.
  const shared = sharingOn(store), old = collabOf(store.doc)
  // (an invited copy that takes new keys says nothing about its owner's room)
  if (old && !neverShared(store) && ownCopy(old)) {
    // this browser's other windows and older files stay off from here on (`resetHere`)
    noteReset(old.room)
    session.announceReset(old.room)
  }
  stopSharing(session, store)
  const minted = await mintCollab(), fresh: CollabBlock = { ...minted, on: shared }
  if (old && neverShared(store)) {
    // (a file from before the first share: it was shared from here under other keys, and those are reset)
    const had = await keptKeys(old)
    if (had) { noteReset(had.creds.room); session.announceReset(had.creds.room) }
    // nobody has any of these, so the other windows go on with the same new ones
    const { shared: _s, ...creds } = minted
    session.announceReset(old.room, await seal(old, creds))
  }
  if (old && old.shared !== false) delete fresh.shared
  const doc = store.doc as DashDoc & { collab?: CollabBlock }
  // fresh keys = the revocation; carry the rotate-survivors (sync, links) from
  // the old block (kernel/src/docfields.ts COLLAB_ROTATE_KEEP)
  doc.collab = carryThroughRotation(fresh, doc.collab)
  session.forgetRoom()
  // revocation is only real once the FILE holds the new keys
  store.markUnsaved()
}

/** Save-a-copy helpers, via the kernel ALLOWLIST (kernel/src/docfields.ts): a copy
 *  keeps only what is on the list, so a new field — private or not — fails CLOSED.
 *  A reader keeps the READ key and loses every private half AND the sync stamp
 *  (a reader does not contribute), so the relay drops its writes. */
export function readerCopy(collab: CollabBlock): CollabBlock {
  return collabForReader(collab) as unknown as CollabBlock
}

/** An invite copy: the owner's private half stays home; a FRESH owner-signed
 *  invite travels and the top-level role comes from it. Each device that opens it
 *  mints its own member key. The allowlist drops any legacy writer key too. */
export async function inviteCopy(collab: CollabBlock): Promise<CollabBlock | null> {
  // A non-owner holds no key to root the chain in — and returning the SOURCE
  // block would leak writerPriv, sync, an old invite and any other field. Refuse,
  // as spaces does, rather than hand back an un-projected copy.
  if (!collab.ownerPriv) return null
  const invite = await mintInvite(collab.ownerPriv)
  return collabForInvite(collab, invite) as unknown as CollabBlock
}
