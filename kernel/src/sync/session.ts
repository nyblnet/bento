// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento-sync session — the bridge between the CRDT engine (crdt.ts) and the
// running editor. Owns: the differ hook on the store, transports (same-machine
// BroadcastChannel always; an online relay transport can be added), presence,
// and peer catch-up. See docs/collab-design.md.
//
// Wire protocol (one JSON frame per message; E2EE happens inside the online
// transport — this layer never knows):
//   {t:'hello', a, vv, p}    join/announce — receivers reply hello + missing ops
//   {t:'ops',   a, ops}      op batch
//   {t:'need',  a, vv}       gap catch-up request (receivers send missing ops)
//   {t:'p',     a, p}        presence heartbeat   {t:'bye', a}  leave
//   {t:'idq',   a, to, h}    ask `to` for its identity proof `h` (idproof.ts)
// hello and p may carry kp (keyproof.ts) and idk/idh/ik/idp (idproof.ts),
// beside `p`, never inside it.
//
// The differ is the whole integration: every local mutation already flows
// through store.commit/touch → 'doc' event → (debounced) diff against the
// session's shadow → ops out. Remote ops apply surgically by id and re-emit
// the same store events the editor already listens to. Zero editor rewrites.

import { assetsInUse, hasAsset, namedAssets } from './pictures.ts'
import {
  SyncEngine,
  STAND_IN,
  SYNC_V,
  isOp,
  lackSets,
  type Lack,
  BLOB_INLINE_MAX,
  tooLargeForFrame,
  DOC_NODE,
  type BlobRef,
  type CollabCreds,
  type Lost,
  type Op,
  type SyncDoc,
  type SyncStateJSON,
} from './crdt.ts'

// Re-exported: these are DOCUMENT-FORMAT types and live with the engine, but
// every consumer meets them through the session.
export type { BlobRef, CollabCreds, SyncDoc }
import { putBlob, getBlob, dataUriToBytes, bytesToDataUri, encodedSize, MAX_BLOB } from './blobs.ts'
import { mintCollab, keepKeys, keptKeys, wasReset, noteReset, hasOldKeys, ownCopy, openKeys, withKeys, type NextKeys, type SealedKeys, switchOn, switchOff, countChoice, type ShareMark, cachedMemberPub, cachedMemberIdentity, importSignKey } from './online.ts'
import { typedName } from '../author.ts'
import { KeyProofs, signProof, roomIdOf, type KeyProof } from './keyproof.ts'
import { IdProofs, proofHash, idNonce, idProveText, ID_PROOF_REFRESH_MS, ID_RESEND_WINDOW_MS, type IdKeyProof } from './idproof.ts'
import type { IdentityAgent, IdentityProof, PublicIdentity, ResolvedIdentity } from '../identity.ts'
import { lsJson } from '../storage.ts'
import { copy } from '../documentvalue.ts'
import { OwnWords, thisBrowser, type LostWords, type PlaceNow, type WordsHost } from '../ownwords.ts'
import { OwnLetters, type Missing } from '../ownletters.ts'
import { putAway, takeAway, Unseen, wordsOf, type Since } from '../unseen.ts'
import { GoneWords, type GonePlace, type Said } from '../gonewords.ts'

/**
 * The store the session drives, reduced to what it actually touches.
 *
 * Every app already has this: bento/slides' Store satisfies it as written.
 * Stated structurally rather than imported so the kernel does not reach into
 * an app — kernel/README.md's rule.
 */
export interface HostStore {
  doc: SyncDoc
  readOnly?: boolean
  on(event: string, fn: () => void): unknown
  emit(event: string): void
  commit(fn: () => void): void
  setDirty(v: boolean): void
}

/**
 * The app-shaped decisions the session cannot make for itself.
 *
 * This is deliberately SMALL. Of 727 lines, five places knew what a slide was:
 * repairing an emptied document, clamping the current position, pruning a
 * selection of ids that no longer exist, saying where this person is for
 * presence, and recognising embedded media in a refused batch. Everything else
 * — the differ, the shadow, catch-up, gap recovery, blobs, the fork snapshot
 * exchange — was already generic and moved unchanged.
 *
 * A word processor answers all five differently: "empty" is a document with no
 * blocks, "where you are" is a block and a caret rather than a slide and a
 * selection.
 */
export interface SyncHost {
  readonly store: HostStore
  /**
   * Repair the document after a remote change — an emptied container, say.
   * Return true if it mutated the doc.
   *
   * THE REPAIR DOES NOT CONVERGE BY ITSELF. Returning true makes the session
   * mint the change as an ordinary local op, and an op is all it is: two
   * replicas that heal concurrently mint TWO nodes and the CRDT faithfully
   * keeps both. Nothing here deduplicates them.
   *
   * So any id the repair creates MUST be derived from stable document data —
   * `docId`, or the content — and never freshly generated, so that concurrent
   * healers produce the SAME node and the merge collapses it. bento/slides
   * gets away with a random id because a spare blank slide is visible and
   * harmless; a spare page in a space is a phantom in the sidebar, and a spare
   * paragraph is one somebody has to notice and delete.
   *
   * This comment previously said the session "mints the repair as a local op
   * so every replica converges on one healer's version", which reads as though
   * convergence were handled for you. It is not, and that belief is exactly
   * what produces a random-id heal. (Caught by the bento/spaces session, which
   * hit the race while writing its own adapter.)
   */
  heal(): boolean
  /**
   * Snapshot per-tab view state BEFORE a remote change is applied. Optional:
   * a shape whose view survives any edit does not need one.
   *
   * It exists because clamping after the fact is not enough. Keeping the user
   * on the same slide when someone else deletes a different one requires
   * knowing which slide they were on by IDENTITY, and after the apply that
   * information is gone — the index now points at whatever moved into the gap.
   * bento/slides fixed exactly this upstream (#262) and the fix is unavailable
   * to a post-hoc clamp.
   */
  captureView?(): unknown
  /**
   * Reconcile per-tab view state (current position, selection) with a document
   * that changed underneath it, given whatever `captureView` returned. Return
   * true if the SELECTION changed, which is the only part the session has to
   * announce.
   */
  clampView(view?: unknown): boolean
  /** Where this replica is, for presence. */
  presence(): { at: string; sel: string[] }
  /**
   * Store events fired after EVERY remote change.
   *
   * Was hard-coded to `'doc'`, which is what bento/slides calls "something in
   * the document changed, repaint". It is not universal: in bento/spaces the
   * same name is the DIRTY/STATUS signal and repainting goes through 'tree'
   * and 'page', so emitting it for a remote op would label a colleague's edit
   * "Edited" in this user's chrome. Which events a remote change should raise
   * is the app's to say — the kernel knowing one app's vocabulary is exactly
   * what this seam exists to stop.
   *
   * (Raised by the bento/spaces session reviewing this interface. The kernel
   * had shipped its own app's habit as a default.)
   */
  readonly changeEvents: readonly string[]
  /** Extra events a STRUCTURAL remote change needs, on top of changeEvents. */
  readonly structureEvents: readonly string[]
  /** Events that should push a fresh presence frame when the app emits them. */
  readonly presenceEvents: readonly string[]
  /**
   * Stamp the CRDT state into files nobody has shared yet, too (stampInto). It is
   * what lets two copies edited apart merge once they go live. It also holds text
   * that was deleted, so an app that never put it in such files leaves this out.
   */
  readonly stateBeforeSharing?: boolean
  /** Items name pictures by key (pictures.ts), and files are saved without those nothing
   *  names: a picture that is named again travels again, and one that is missing is asked for. */
  readonly namesPictures?: boolean
  /** Where people write words in values that travel whole (ownwords.ts); this copy looks after its own person's. */
  readonly words?: WordsHost
  /** Structural probe: does this refused batch carry embedded media? */
  carriesMedia(ops: Op[]): boolean
  /**
   * The engine BOUND to this app's document shape.
   *
   * Passed as the class, not an instance, because the session constructs one
   * per attach and restores one from saved state — and `fromJSON` on a bound
   * subclass returns that subclass (pinned by scripts/test-sync-shape.ts).
   * A session that built a bare `SyncEngine` here would silently hold slides'
   * shape for every app.
   */
  readonly engine: {
    new (actor: string): SyncEngine
    fromJSON(actor: string, json: SyncStateJSON): SyncEngine
  }
}

export interface PresenceInfo {
  name: string
  /** this person typed no name, and `name` is their bento/id address (myName). Show it, but never offer it where a
   *  person is picked for the document: it gets in there only when its owner types it. Older versions ignore it. */
  unnamed?: true
  color: string
  /**
   * WHERE THIS PERSON IS — a slide id in bento/slides, a page id in
   * bento/spaces, a block id in bento/type.
   *
   * The NAME is wrong for three of the four apps and is kept anyway, because
   * it is on the wire: deployed clients read this field, and the relay stores
   * frames containing it. Renaming it to `at` would fork presence between
   * versions for no user-visible gain — a live session would show colleagues
   * as nowhere. The app-side name IS `at` (SyncHost.presence returns `{at,
   * sel}`), so the honest name is used everywhere it costs nothing, and the
   * frozen one only where it is load-bearing.
   */
  slide: string
  /** selected element ids */
  sel: string[]
  /** element id currently being text-edited (in-text presence) */
  editing?: string
  /** v2 fine-grained: the key this copy signs with, as received: ask
   *  SyncSession.keyProven(actor, pub) before treating it as this peer's key. */
  pub?: string
  /** capability of this copy, derived by the SENDER from its collab material.
   *  A claim as received; nothing in the kernel derives anything from it. */
  role?: 'owner' | 'editor' | 'viewer'
  /** the tab is backgrounded (document.hidden) — the UI can dim the avatar
   *  instead of treating a throttled beat as a departure. Presence only; never
   *  in the document. Absent = present/unknown. */
  away?: boolean
}

export interface Peer extends PresenceInfo {
  actor: string
  at: number
}

/** whoami's address as a name: text, and no longer than a name may be. */
const addressOf = (me: PublicIdentity): string => (typeof me.email === 'string' ? me.email.slice(0, 254) : '')

/**
 * The identity this copy carries now (`SyncSession.ownIdentity`): its key and proof, and what its beats carry with it.
 * `proven`: a possession proof the others still accept. `lapsed`: the host did not sign for the last one.
 * `waiting`: none was asked for yet.
 */
export interface OwnIdentity { pub: string; proof: IdentityProof; beats: 'proven' | 'lapsed' | 'waiting' }

/** identity in presence (idproof.ts): top-level, never inside `p` */
interface IdFrameFields { idk?: string; idh?: string; ik?: IdKeyProof; idp?: IdentityProof }
/** `lack`: the numbers within `vv` whose edit the sender does not have (older versions ignore it) */
interface HelloFrame extends IdFrameFields { t: 'hello'; a: string; vv: Record<string, number>; lack?: Lack; p: PresenceInfo; kp?: KeyProof }
interface OpsFrame { t: 'ops'; a: string; ops: Op[] }
/** `stored`: the room keeps a snapshot of `vv` now, under this number. `pictures`: keys of
 *  pictures this copy names and lacks. (Older versions ignore both.) */
interface NeedFrame { t: 'need'; a: string; vv: Record<string, number>; lack?: Lack; stored?: number; pictures?: string[] }
interface PresFrame extends IdFrameFields { t: 'p'; a: string; p: PresenceInfo; kp?: KeyProof }
/** ask `to` for the identity proof whose hash is `h` */
interface IdqFrame { t: 'idq'; a: string; to: string; h: string }
interface ByeFrame { t: 'bye'; a: string }
/** state-based fork merge: a rejoining offline-edited copy announces itself */
interface SnapFrame {
  t: 'snap'
  a: string
  doc: SyncDoc
  state: SyncStateJSON
}
/** every frame is stamped with the sync protocol version (`pv: SYNC_V`) by
 * send(); frames without the current pv (old builds, stale relay logs from
 * the bare-id era) are dropped in onFrame — their keys don't interoperate */
/** Between tabs of one browser only: this document is shared now. `collab` is each
 *  copy's own and never syncs, so a second tab would stay off, and save a file that is. */
interface SharedFrame { t: 'shared'; a: string; room: string }
/** Between tabs of one browser only: a person started or stopped sharing this document,
 *  at `at`. Never a key as it is: `keys` are those of `room`, for a tab that still has the
 *  ones from before the first share (online.ts nextKeys). `reset`: access to `room` was
 *  reset, and a copy that has its keys stays off. Older versions ignore it. */
interface SharingFrame { t: 'sharing'; a: string; room: string; on: boolean; at: number; reset?: true; keys?: SealedKeys; pv?: number }
export type Frame = (HelloFrame | OpsFrame | NeedFrame | PresFrame | ByeFrame | SnapFrame | IdqFrame | SharedFrame) & {
  pv?: number
}

export interface Transport {
  readonly kind: string
  /** a connection was made at some time (the online transport) */
  readonly begun?: boolean
  send(frame: Frame): void
  close(): void
  // ——— broadcast (the online transport only; BroadcastChannel has no show) ———
  /** resolves once the socket may write (proven, or an older/relay reader) */
  writeReady?(): Promise<void>
  /** true when this is a receive-only audience socket */
  readonly audience?: boolean
  /** import (or clear, with null) the per-show key Ke */
  setShowKey?(rawB64: string | null): Promise<void>
  /** resolves once the present connection may carry a show; false = never will */
  showReady?(): Promise<boolean>
  // The three below resolve false when the frame did not go out.
  /** an op batch to the audience, sealed under Ke; `view`: see projectToAudience */
  sendAud?(ops: Op[], view?: Op[]): void | Promise<unknown>
  /** the whole projected document to the audience, under Ke */
  sendAudSnap?(doc: SyncDoc, state: SyncStateJSON): void | Promise<unknown>
  /** a control verb: live/end (signed literal) or nav/black/laser (under Ke) */
  sendVerb?(kind: 'live' | 'end' | 'nav' | 'black' | 'laser', payload?: unknown): void | Promise<unknown>
  /** store a snapshot in the room, after the edit frame that announces it */
  store?(): void
}

/** Why a show did not start. `no-connection`: the relay could not be reached in
 *  time, or was lost while starting; trying again can work. `cancelled`: ended,
 *  replaced by another start, or its connection was taken away. */
export class ShowStartError extends Error {
  code: 'no-connection' | 'cancelled'
  constructor(code: 'no-connection' | 'cancelled') {
    super(`the show did not start: ${code}`)
    this.code = code
  }
}

/** What a broadcast surfaces to the app. The audience acts on `verb` and
 *  `closed`; the presenter on `checkpoint` (send a fresh audsnap — the session
 *  does that for you) and `count`. */
export type ShowEvent =
  | { t: 'verb'; kind: 'nav' | 'black' | 'laser'; payload: unknown }
  | { t: 'closed'; code: number }
  | { t: 'checkpoint' }
  | { t: 'count'; n: number }
  /** presenter: sharing was stopped in another tab, and the show with it */
  | { t: 'stopped' }
  /** presenter: the connection was lost and nothing reaches the audience (`on` false),
   *  or the show goes on after `away` ms */
  | { t: 'link'; on: boolean; away: number }
  /** presenter: away too long, the show is over */
  | { t: 'over' }

/** The presenter's control surface, live only while a show is on. Every call
 *  is a no-op before the socket is proven — startShow awaits that first. */
export interface ShowVerbs {
  nav(payload: unknown): void
  black(payload: unknown): void
  laser(payload: unknown): void
}

/** What the app injects to run a show. The kernel never learns the app's field
 *  names: `projectOp` decides which ops an audience may see, `snapshot` returns
 *  the ALREADY-PROJECTED document. Both are the app's (slides/src/audience.ts). */
export interface ShowConfig {
  /** raw AES-GCM show key Ke, base64url */
  showKey: string
  /** null = the audience may not see what this op changes. Asked first, so that such
   *  an edit costs nothing; what is sent is made from snapshot() (projectToAudience). */
  projectOp(op: Op): Op | null
  /** the projected document ONLY. The session builds the sync state itself
   *  (freshAudState) — an adopt of this doc, so no stash or text history leaks
   *  past the projection. The app must NOT supply a state; there is nowhere it
   *  could get a safe one. A copy: the session keeps it to compare the next with. */
  snapshot(): { doc: SyncDoc }
}

/**
 * Why the relay refused a frame (`{ctl:'refused', code, …}` — see
 * server/sync-worker). Everything but 'rate-limited' is PERMANENT for the
 * frame that drew it: retrying can only reproduce the refusal.
 */
export type RefusalCode = 'too-large' | 'storage-failed' | 'room-full' | 'rate-limited'

/**
 * Something the user deserves to know about the live session. The transport
 * detects it, the session records the consequence, the editor renders the
 * sentence (t() must run at display time, so no text crosses this boundary).
 */
export interface SyncNotice {
  code: RefusalCode
  /** true = the change will never reach collaborators (too large); false = kept, and sent again */
  permanent: boolean
  /** how many ops were abandoned (0 when the refused frame wasn't ours to name) */
  ops: number
  /** the abandoned ops carried embedded media — lets the UI say "that image" */
  media?: boolean
  /** the refused frame was a whole-deck SNAPSHOT, not a single change (the relay
   *  could not attribute it to any op of ours). Lets the UI say "this deck is too
   *  large to share" rather than "that change is too large". `ops` is 0 here. */
  snapshot?: boolean
}

/** Same-machine transport: every open tab/window of this document. */
class BroadcastTransport implements Transport {
  readonly kind = 'local'
  private ch: BroadcastChannel
  constructor(docId: string, onFrame: (f: Frame) => void) {
    this.ch = new BroadcastChannel(`bento-sync-${docId}`)
    this.ch.onmessage = (ev) => onFrame(ev.data as Frame)
  }
  send(frame: Frame) {
    this.ch.postMessage(frame)
  }
  close() {
    this.ch.close()
  }
}

const PEER_COLORS = ['#FF9E8A', '#8FA3BF', '#7FC8A9', '#E8C468', '#C792EA', '#6AB7D6', '#E88AB0', '#A9C77F']

const actorColor = (actor: string): string => {
  let h = 0
  for (let i = 0; i < actor.length; i++) h = (h * 31 + actor.charCodeAt(i)) >>> 0
  return PEER_COLORS[h % PEER_COLORS.length]
}

/**
 * Actor id: fresh per SESSION INSTANCE, deliberately — a reloaded tab is a
 * new replica with empty CRDT state, and the engine skips "own" ops on
 * apply, so reusing an id would make relay replay of the previous
 * incarnation's ops a no-op. Random ids sidestep the whole class.
 */
function tabActor(): string {
  return Math.random().toString(36).slice(2, 10)
}

/** The same catch-up is neither asked for nor answered again this soon. Without
 *  this, one op whose gap never closes kept two copies answering each other. */
const NEED_REPEAT_MS = 30_000
/** how long a copy that lacks something may be catching up by itself; up to twice this */
const OWED_WAIT_MS = 700
/** a snapshot is the whole document: at most one in this time, for whoever lacks something */
const OWED_REPEAT_MS = 10_000
/** the room lacks something: how long until it is stored, up to twice this, by the one it is
 *  up to, and by any other copy if that one did not */
const STORE_WAIT_MS = 1_000
const STORE_OTHERS_MS = 6_000
/** pictures: how long until a copy looks for those it lacks, and until one that has them
 *  answers (up to twice each); how many at once; how often the same one is
 *  sent again, by anybody */
const PICTURES_WAIT_MS = 1_000
const PICTURES_ANSWER_MS = 400
const PICTURES_AT_ONCE = 20
const PICTURE_TIMES = 3
/** and how much of them in all, in characters, whoever sends them */
const PICTURES_SIZE = 8_000_000
/** A refusal that keeps the edit is told at most this often (as the transport
 *  does for a rate limit). */
const KEPT_NOTICE_MS = 60_000
/** The node a stand-in for an undeliverable op deletes (see `refused`). No app makes this id. */
const isStandIn = (o: Op) => o.op === 'del' && o.id === STAND_IN
const DIFF_DEBOUNCE_MS = 90
/** first shares in two tabs this close together are one press too many, not two choices */
const AT_ONCE_MS = 5000
const HEARTBEAT_MS = 5000
// The TTL must clear the worst LEGITIMATE beat interval, not a multiple of the
// ideal one. A browser throttles a backgrounded tab's timers hard — Chrome to
// about once a MINUTE after a few minutes hidden, Safari sooner — so a
// collaborator whose tab is in the background still beats, just every ~60 s. At
// 13 s (2.6× the 5 s ideal) the sweep dropped them between throttled beats and
// the next beat re-added them: everyone saw that person leave and rejoin once a
// minute. 75 s clears the 60 s throttle with margin. A real departure is still
// gone within 75 s (and instantly on `bye`); backgrounded peers also send
// `away` so the UI can dim rather than wait.
const PEER_TTL_MS = 75000
/** Blob offload backoff for one asset after a failed upload: 5 s, doubling,
 *  capped at 5 min. Without it every edit re-sent a failing upload. */
const OFFLOAD_HOLD_MS = 5000
const OFFLOAD_HOLD_MAX_MS = 5 * 60_000
/** How long an offload pass waits for the socket's `ready` (write ticket). */
const OFFLOAD_READY_WAIT_MS = 10_000
/** How long a show waits for a connection that may carry it. A lost connection is
 *  tried again after at most 30 s (OnlineTransport.retry), so this leaves at least
 *  one new attempt, and 15 s for it to connect, replay the room and be proven. The
 *  presenter sees that it is connecting, and can cancel. */
const SHOW_READY_WAIT_MS = 45_000
const byteLength = (x: unknown) => new TextEncoder().encode(JSON.stringify(x)).length
/** A batch of a show's edits of more bytes than this goes as a snapshot instead. */
const SHOW_EDIT_MAX = 150_000
/** A presenter back after longer than this does not go live again unasked: a computer
 *  that slept through the talk would take the audience from whoever presents now. */
const SHOW_AWAY_MAX_MS = 10 * 60_000
/** One upload's ceiling before it is aborted (see offloadPass). */
const OFFLOAD_PUT_TIMEOUT_MS = 120_000
type BlobCredsT = { base: string; room: string; tok: string; rawKey: Uint8Array }

/** Offload once the inline assets TOTAL runs past this, even if no single one is
 *  over BLOB_INLINE_MAX — the "fifty 50 KB icons" deck whose sum overflows a
 *  frame. Below the relay MAX_FRAME with room for the document and its state. */
const INLINE_TOTAL_MAX = 256 * 1024

/**
 * Which inline assets to offload to blobs. Pure, so it is tested without a relay
 * (session.offloadAssets does the upload). Two rules:
 *   · per-asset  — anything over `inlineMax` (too big to ride in an op);
 *   · cumulative — when the inline TOTAL is over `totalMax`, the LARGEST inline
 *     assets, biggest first, until the remaining inline bytes are back under it.
 * `offloadable` is false for a raw-SVG asset (not a data: URI) — it stays inline
 * because there is nothing to blob; it still counts toward the total.
 */
export function assetsToOffload(
  entries: Array<{ key: string; len: number; offloadable: boolean }>,
  inlineMax: number,
  totalMax: number,
): Set<string> {
  const picks = new Set<string>()
  let total = 0
  for (const e of entries) total += e.len
  for (const e of entries) if (e.offloadable && e.len > inlineMax) picks.add(e.key)
  if (total > totalMax) {
    let rem = total
    for (const e of entries) if (picks.has(e.key)) rem -= e.len
    for (const e of entries.filter((e) => !picks.has(e.key) && e.offloadable).sort((a, b) => b.len - a.len)) {
      if (rem <= totalMax) break
      picks.add(e.key)
      rem -= e.len
    }
  }
  return picks
}

export class SyncSession {
  readonly actor: string
  state!: SyncEngine
  private shadow = ''
  private docId = ''
  private log: Op[] = []
  /** nodes, or their text, whose edit was undeliverable: sent whole once they fit (crdt.ts DiffOpts) */
  private lost = new Map<string, Lost>()
  private logChanges = 0 // up by one or more at every change to log: its length can repeat
  private transports: Transport[] = []
  private peersMap = new Map<string, Peer>()
  /** presence key proof: per-actor verification state (keyproof.ts) */
  private proofs = new KeyProofs()
  /** bumped per document, so a beat judged for the previous one is discarded */
  private proofGen = 0
  /** outgoing presence, in order, behind any proof still being signed */
  private presQueue: Promise<void> = Promise.resolve()
  private presPending = 0
  /** the last proof timestamp this actor sent; strictly increasing */
  private lastProofT = 0
  private signKeys = new Map<string, Promise<CryptoKey | null>>()
  /** identity proofs peers carry in presence: per-actor verification state (idproof.ts) */
  private ids = new IdProofs()
  /** this copy's own identity, set only from whoami in THIS open (useIdentity) */
  private idSelf: { agent: IdentityAgent; pub: string; proof: IdentityProof; hash: string; account: string; address: string } | null = null
  /** bumped whenever idSelf is set or cleared, so a stale whoami or signature is discarded */
  private idGen = 0
  /** the current possession proof for idSelf */
  private idIk: { t: number; g: string; room: string; hash: string } | null = null
  /** after a refused or failed signature, no new one is asked for before this */
  private idRetryAt = 0
  /** the next presence frame carries the proof itself (it changed, or was asked for) */
  private idSendFull = false
  private idLastAnswer = 0
  private idAnswerTimer: ReturnType<typeof setTimeout> | null = null
  private applying = false
  private diffTimer: number | null = null
  private heartbeat: number | null = null
  private peerListeners = new Set<() => void>()
  private noticeListeners = new Set<(n: SyncNotice) => void>()
  private editingEl: string | undefined
  /** extra transports (the online relay) get plugged in here */
  private makeExtraTransports: Array<(docId: string, onFrame: (f: Frame) => void) => Transport> = []

  private readonly host: SyncHost
  /** the app's store — every call site below predates the host and still reads
   *  `this.store`, which is exactly the point: the move changed the seam, not
   *  the session's logic */
  private get store(): HostStore { return this.host.store }

  constructor(host: SyncHost) {
    this.host = host
    const store = host.store
    this.actor = tabActor()
    this.attach()
    store.on('doc', () => this.onLocalChange())
    for (const ev of host.presenceEvents) store.on(ev, () => this.pushPresence())
    window.addEventListener('beforeunload', () => this.broadcast({ t: 'bye', a: this.actor }))
    // A backgrounded tab's heartbeat is throttled to ~once a minute, so beat the
    // instant it changes visibility: on return the peer refreshes before the TTL
    // could sweep it, and on leaving it carries `away` so peers dim promptly.
    // visibilitychange fires unthrottled in both directions.
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => this.pushPresence())
    }
  }

  // --- lifecycle -----------------------------------------------------------

  /** a restored offline fork still owes the room its snapshot */
  private forkPending = false

  /**
   * This replica carries offline-fork contributions that live only in its doc
   * VALUES + restored registers, never as replayable log ops. `forkPending`
   * drives the ONE broadcast at our own hello and is cleared once the relay has
   * our server snapshot; this stays set for the session, because a peer that
   * joins LATER still can't learn those contributions from the log. Online late
   * joiners recover from the relay's server snapshot, but a same-machine tab
   * joins over BroadcastChannel, which has no replay — so we re-snap each new
   * peer while this holds (see onFrame 'hello').
   */
  private carriesForkState = false

  /**
   * What the room's stored snapshot covers, as far as this copy knows. The relay keeps ONE
   * and tells nobody, so this is replaced, never added to: by the one it sent us, by ours
   * once it got through, and by another copy's once that one says so (`need` with `stored`,
   * the number it is kept under: the highest is the one that is there).
   */
  private roomVV: Record<string, number> = {}
  private roomLack: Lack | undefined
  private roomQ = -1
  /** the last one stored, as far as this copy knows, is ours */
  private roomIsOurs = false
  /** store one although the versions say that nothing is missing (recoverFromDiffFailure) */
  private forceStore = false
  /** the size at which the relay found this document too large */
  private tooLargeAt = 0
  private storeTimer: ReturnType<typeof setTimeout> | null = null
  /** Other copies that lack something only a snapshot can bring them, by what they have. */
  private owed = new Map<string, { vv: Record<string, number>; lack?: Lack; tab: boolean }>()
  private owedTimer: ReturnType<typeof setTimeout> | null = null
  private paidAt = 0

  /** Too large for the relay, and not much smaller since. */
  private get tooLarge(): boolean { return !!this.tooLargeAt && this.shadow.length > this.tooLargeAt * 0.9 }

  /**
   * Is there anything here that a copy with `vv` lacks and the log cannot give it? Edits
   * made before this file was opened are not in the log: they are in the document and its
   * state, and a snapshot is how they travel.
   */
  private lacks(vv: Record<string, number>, lack?: Lack): boolean {
    const mine = lackSets(this.state.lack()), theirs = lackSets(lack), inLog = new Map<string, Set<number>>()
    const has = (a: string, s: number) => s <= (vv[a] ?? 0) && !theirs[a]?.has(s)
    const have = (a: string, s: number) => s <= (this.state.vv[a] ?? 0) && !mine[a]?.has(s)
    for (const o of this.log) if (!has(o.a, o.s) && have(o.a, o.s)) inLog.set(o.a, (inLog.get(o.a) ?? new Set()).add(o.s))
    return Object.entries(this.state.vv).some(([a, s]) => {
      const from = vv[a] ?? 0
      let n = Math.max(0, s - from)
      for (const x of mine[a] ?? []) if (x > from) n--
      for (const x of theirs[a] ?? []) if (x <= from && have(a, x)) n++
      return n > (inLog.get(a)?.size ?? 0)
    })
  }

  /**
   * A copy told what it has. If that lacks something of this one's, it gets a snapshot:
   * its own word is the only proof that ours arrived, whatever we sent before. Not at
   * once: it may be catching up, and of several copies that could help one is enough.
   */
  private owe(peer: string, vv: Record<string, number>, lack: Lack | undefined, tab: boolean) {
    if (!vv || typeof vv !== 'object') return
    if (this.tooLarge || !this.lacks(vv, lack)) { this.owed.delete(peer); return }
    this.owed.set(peer, { vv: { ...vv }, lack, tab })
    if (this.owedTimer) return
    const wait = Math.max(OWED_WAIT_MS * (1 + Math.random()), this.paidAt + OWED_REPEAT_MS - Date.now())
    this.owedTimer = setTimeout(() => {
      this.owedTimer = null
      const due = [...this.owed.values()].some((o) => this.lacks(o.vv, o.lack))
      this.owed.clear()
      if (!due) return
      this.paidAt = Date.now()
      const s = this.snapshot()
      this.broadcast({ t: 'snap', a: this.actor, doc: s.doc, state: s.state })
    }, Math.min(wait, OWED_REPEAT_MS))
  }

  /** Does the room lack something that only a snapshot can bring it? */
  private get roomLacks(): boolean { return !this.tooLarge && (this.forceStore || this.lacks(this.roomVV, this.roomLack)) }

  /**
   * The room lacks something, and somebody has to store it: whoever stored last without it,
   * or whose edits they are, soon; the others later, if it is still missing then.
   */
  private storeSoon() {
    if (this.storeTimer || !this.roomLacks) return
    const wait = this.roomIsOurs || this.forkPending ? STORE_WAIT_MS : STORE_OTHERS_MS
    this.storeTimer = setTimeout(() => {
      this.storeTimer = null
      if (!this.roomLacks) return
      this.send({ t: 'ops', a: this.actor, ops: [] })
      for (const tr of this.transports) tr.store?.()
    }, wait * (1 + Math.random()))
  }

  private lookTimer: ReturnType<typeof setTimeout> | null = null
  /** pictures this copy has asked for */
  private asked = new Set<string>()
  private answerTimer: ReturnType<typeof setTimeout> | null = null
  /** pictures to send again, with the register each had when it was asked for */
  private wanted = new Map<string, string>()
  /** those that somebody asked for: how often each was sent since by anybody, and how much that was */
  private sentAgain = new Map<string, number>()
  private sentAgainSize = 0

  private inUse(doc: SyncDoc): Set<string> { return assetsInUse(doc as never, this.state.S.skipDoc, this.state.S.parents) }

  /** The pictures this document names and does not have. */
  missingPictures(): string[] {
    if (!this.host.namesPictures) return []
    return [...this.inUse(this.store.doc)].filter((k) => !hasAsset(this.store.doc as never, k))
  }

  /** Ask for what is missing: once for each, and again (`anew`) when somebody new is there. */
  private lookForPictures(anew = false) {
    if (!this.host.namesPictures) return
    if (anew) this.asked.clear()
    this.lookTimer ??= setTimeout(() => {
      this.lookTimer = null
      const left = this.missingPictures().filter((k) => !this.asked.has(k)), pictures = left.slice(0, PICTURES_AT_ONCE)
      if (!pictures.length) return
      for (const k of pictures) this.asked.add(k)
      this.send({ t: 'need', a: this.actor, vv: this.state.vv, pictures })
      if (left.length > pictures.length) this.lookForPictures()
    }, PICTURES_WAIT_MS * (1 + Math.random()))
  }

  private pictureReg(k: string): string { return JSON.stringify(['assets', 'blobs'].map((f) => this.state.regs[`${DOC_NODE} ${f}.${k}`] ?? 0)) }

  /** May this copy change the document for others? */
  private get mayEdit(): boolean {
    const role = this.store.doc.collab?.role
    return !this.store.readOnly && role !== 'reader' && role !== 'audience'
  }

  private maySendAgain(k: string): boolean {
    return hasAsset(this.store.doc as never, k) && (this.sentAgain.get(k) ?? 0) < PICTURE_TIMES && this.sentAgainSize < PICTURES_SIZE
  }

  /** Somebody lacks these. One copy that has a picture, and still uses it, sends it again as
   *  an edit: the room keeps it then, and everybody else who lacks it has it too. */
  private answerPictures(keys: unknown) {
    if (!this.host.namesPictures || !this.mayEdit || !Array.isArray(keys)) return
    const some = keys.slice(0, PICTURES_AT_ONCE).filter((k): k is string => typeof k === 'string' && k.length <= 200 && this.maySendAgain(k))
    if (!some.length) return
    for (const k of some) if (!this.sentAgain.has(k)) this.sentAgain.set(k, 0)
    const used = this.inUse(this.store.doc)
    for (const k of some) if (used.has(k)) this.wanted.set(k, this.pictureReg(k))
    this.answerNext()
  }

  /** One at a time, any of them: of several copies that have them, each sends others. */
  private answerNext() {
    if (!this.wanted.size) return
    this.answerTimer ??= setTimeout(() => {
      this.answerTimer = null
      // not those that somebody sent meanwhile
      for (const [k, reg] of this.wanted) if (this.pictureReg(k) !== reg || !this.maySendAgain(k)) this.wanted.delete(k)
      const due = [...this.wanted.keys()], k = due[Math.floor(Math.random() * due.length)]
      if (k === undefined || !this.mayEdit) return
      this.wanted.delete(k)
      this.flush()
      const ops = this.state.resendAsset(this.store.doc, k)
      if (ops.length) {
        this.countAgain(ops)
        this.log.push(...ops)
        this.logChanges++
        this.broadcast({ t: 'ops', a: this.actor, ops })
      }
      this.answerNext()
    }, PICTURES_ANSWER_MS * (1 + Math.random()))
  }

  /** Pictures sent since somebody asked for them, by us or by others. */
  private countAgain(ops: Op[]) {
    for (const o of ops) {
      if (o.op !== 'set' || o.el || o.sl || !/^(assets|blobs)\./.test(o.k) || o.v === undefined) continue
      const k = o.k.slice(o.k.indexOf('.') + 1)
      const n = this.sentAgain.get(k)
      if (n === undefined) continue // an ordinary edit: a new picture, or the reference to one
      this.sentAgain.set(k, n + 1)
      this.sentAgainSize += typeof o.v === 'string' ? o.v.length : 200
    }
  }

  /** Pictures that `ops` put into use again. Others may have saved without them since. */
  private usedAgain(before: SyncDoc, ops: Op[]): string[] {
    if (!this.host.namesPictures) return []
    const named = [...namedAssets(JSON.stringify(ops))].filter((k) => hasAsset(before as never, k) && hasAsset(this.store.doc as never, k))
    if (!named.length) return []
    const was = this.inUse(before)
    return named.filter((k) => !was.has(k))
  }

  private sayTimer: ReturnType<typeof setTimeout> | null = null
  /** What we have now, so that nobody sends it again: once for several that came together. */
  private sayWhatWeHave() {
    this.sayTimer ??= setTimeout(() => {
      this.sayTimer = null
      this.send({ t: 'need', a: this.actor, ...this.have })
    }, OWED_WAIT_MS)
  }

  /** The relay has our snapshot of `state`; null: it refused it, so it is still owed. */
  roomStored(state: SyncStateJSON | null, code?: string, q = 0) {
    if (!state) {
      this.roomVV = {}
      this.roomLack = undefined
      this.roomQ = -1
      this.forkPending = true
      if (code === 'too-large') this.tooLargeAt = this.shadow.length
      return
    }
    // Not the state's own list: that names the edits which wait here, too. The room has them,
    // behind the snapshot, and everybody would send them once more.
    const lack = this.missing.get(state)
    this.send({ t: 'need', a: this.actor, vv: state.vv, ...(lack ? { lack } : {}), stored: q })
    if (this.roomHolds(state.vv, lack, q)) this.roomIsOurs = true
    this.forceStore = false
    this.tooLargeAt = 0
    if (!this.roomLacks) this.forkPending = false
    this.storeSoon() // something came while it was on its way
  }

  /** The room keeps a snapshot of `vv` under the number `q`, unless a later one is known. */
  private roomHolds(vv: Record<string, number>, lack: Lack | undefined, q: number): boolean {
    if (q <= this.roomQ) return false // of two with one number the relay keeps the first
    this.roomVV = { ...vv }
    this.roomLack = lack
    this.roomQ = q
    this.roomIsOurs = false
    return true
  }

  /** What this copy has, for `hello` and `need`. */
  private get have(): { vv: Record<string, number>; lack?: Lack } {
    const lack = this.state.lack()
    return { vv: this.state.vv, ...(lack ? { lack } : {}) }
  }

  /** `o` got the snapshot `st`, too */
  private covers(o: { vv: Record<string, number>; lack?: Lack }, st: SyncStateJSON | undefined) {
    const old = lackSets(o.lack), its = lackSets(st?.lack), left: Lack = {}
    for (const a of new Set([...Object.keys(old), ...Object.keys(its)])) {
      const was = o.vv[a] ?? 0, now = st?.vv?.[a] ?? 0
      left[a] = [...new Set([...(old[a] ?? []), ...(its[a] ?? [])])].filter((n) =>
        (n > was || old[a]?.has(n)) && (n > now || its[a]?.has(n)))
    }
    for (const [a, s] of Object.entries(st?.vv ?? {})) if (typeof s === 'number' && s > (o.vv[a] ?? 0)) o.vv[a] = s
    o.lack = left
  }

  /** the loaded doc arrived carrying collab creds (was saved/shared) */
  private bornWithCollab = false
  /** the user opted in this session (shared a copy, or hit "Go live") */
  private explicitShare = false

  /** Should this doc auto-connect to the relay on open? See attach(). */
  shareEligible(): boolean {
    return this.bornWithCollab || this.explicitShare
  }

  /** The newest choice to start or stop sharing made in any tab of this browser, by
   *  room, and its place among all this page heard of. `collab.on` is what this tab does;
   *  this is what people asked for. */
  private choices = new Map<string, { on: boolean; at: number; nth: number }>()
  /** Sharing is on here for an action that may still be cancelled (startSharing). */
  sharingOpen = false
  private sharingListeners = new Set<(on: boolean) => void>()

  /** Another tab switched this one's sharing on or off: say so, and repaint. */
  onSharing(fn: (on: boolean) => void): () => void {
    this.sharingListeners.add(fn)
    return () => this.sharingListeners.delete(fn)
  }

  /** A person started sharing in this tab. The other tabs of this browser follow. */
  tellTabs() {
    if (this.store.doc.collab?.on !== false) this.chose(true)
  }

  /**
   * A person started or stopped sharing in this tab: tell the other tabs. The newest
   * choice wins in all of them, a stop on a tie. `since` is for an action that began
   * then: a choice made after that is newer than it, and is followed instead.
   */
  chose(on: boolean, since?: ShareMark) {
    this.sharingOpen = false
    const c = this.store.doc.collab, room = c?.room
    if (!room || c.role === 'reader') return // a view-only copy speaks for nobody
    if (on && this.staysOff()) return
    const was = this.choice(room)
    if (!since || !was || was.nth <= since.heard) {
      // newer than anything before it, whatever became of the clock
      const at = Math.max(since?.at ?? Date.now(), was ? was.at + 1 : 0)
      this.choices.set(room, { on, at, nth: countChoice() })
      this.toTabs(this.choiceFrame(room, { on, at }))
      if (on) this.toTabs({ t: 'shared', a: this.actor, room }) // all that builds of 2026-12-22 on know
    }
    this.follow(room)
  }

  /** Rooms of this document whose access was reset, and when: told to every tab opened since. */
  private resets = new Map<string, Map<string, number>>()
  private resetFrame(room: string, at: number) { return { t: 'sharing', a: this.actor, room, on: false, at, reset: true } }

  /** Access to `room` was reset here (online.ts rotateKeys): the other tabs hear of it. */
  tellReset(room: string) {
    const at = Math.max(Date.now(), (this.choice(room)?.at ?? 0) + 1)
    this.keepReset(room, at)
    this.toTabs(this.resetFrame(room, at))
    // nobody has a copy for the new room yet: there is nothing to look after, and a file for others is made from this one
    this.lookAfter()
  }
  private keepReset(room: string, at: number) {
    const its = this.resets.get(this.docId) ?? new Map<string, number>()
    if (its.size < 50 && !its.has(room)) this.resets.set(this.docId, its.set(room, at))
  }

  private oldKeysListeners = new Set<(own: boolean) => void>()
  private toldOldKeys: unknown
  /** This copy has the keys from before access was reset in this browser, so it is off and
   *  stays off (staysOff). Called once, and whenever somebody tries to share it. `own`:
   *  it can take new keys, as it is not a copy made for somebody else. */
  onOldKeys(fn: (own: boolean) => void): () => void {
    this.oldKeysListeners.add(fn)
    return () => this.oldKeysListeners.delete(fn)
  }

  /** Was access reset since this copy got its keys? Then it is switched off, and its user told:
   *  once, or each time they `asked` for sharing. Its edits, and its other tabs, stay. */
  staysOff(asked = false): boolean {
    const c = this.store.doc.collab
    if (!c || !hasOldKeys(c)) return false
    this.sharingOpen = false
    const live = c.role !== 'reader' && this.transports.some((tr) => tr.begun) // (who only reads has nothing to save)
    const off = () => { if (this.store.doc.collab === c) switchOff(this, this.store, live) } // opening it is no edit
    if (this.show) { void this.endShow().finally(off); this.emitShow({ t: 'stopped' }) } else off()
    if (asked || this.toldOldKeys !== c) {
      this.toldOldKeys = c
      for (const fn of this.oldKeysListeners) this.quietly(() => fn(ownCopy(c)))
    }
    return true
  }

  /** An action that began at `since` was cancelled. Did another tab choose meanwhile?
   *  Then this one does as it says. */
  cancelled(since: ShareMark): boolean {
    this.sharingOpen = false
    const room = this.store.doc.collab?.room, choice = room && this.choice(room)
    if (!choice || choice.nth <= since.heard) return false
    this.follow(room!)
    return true
  }

  /** Another file was loaded over this one, with a switch of its own: what a person
   *  chose for its room in this browser still holds. */
  private newCollab() {
    const c = this.store.doc.collab
    if (c === this.seenCollab) return
    this.seenCollab = c
    if (!c?.room) return
    if (c.on !== false && this.staysOff()) return
    this.follow(c.room)
    for (const [room, sealed] of this.moved) if (sealed.room === c.room && this.choices.has(room)) void this.moveTo(room, sealed)
  }
  private seenCollab: unknown

  /** rooms this document was moved to at its first share, with what tells another tab */
  private moved = new Map<string, SealedKeys>()

  /** What people chose last about `room`, also when they chose it for the keys that the
   *  document had before its first share. */
  private choice(room: string) {
    const now = this.choices.get(room), was = this.choices.get(this.moved.get(room)?.room ?? '')
    return now && was ? (was.nth > now.nth ? was : now) : now ?? was
  }

  /** The first share: this document goes on with new keys (online.ts nextKeys). */
  takeKeys({ creds, sealed }: NextKeys) {
    this.before = this.store.doc.collab
    this.moved.set(creds.room, sealed)
    // our own doing, not a file loaded over this one: what was chosen before does not come back (newCollab)
    this.seenCollab = this.store.doc.collab = { ...withKeys(this.store.doc.collab!, creds), on: false }
  }
  /** the block before the first share, for `tie` */
  private before: CollabCreds | undefined

  /** Two tabs shared this document for the first time within moments, each with keys of its
   *  own: a record is not in another tab's storage at once. The lower room wins, and the
   *  other tab moves there. Nobody has a copy for either yet. */
  private tie(s: SharingFrame): boolean {
    const c = this.store.doc.collab, mine = c && this.moved.get(c.room), at = c && this.choice(c.room)?.at
    if (!s.on || !s.keys || !mine || !at || c.on === false || this.sharingOpen || c.room === s.room || mine.room !== s.keys.room || wasReset(s.room) || Math.abs(at - s.at) > AT_ONCE_MS) return false
    const lost = c.room < s.room ? s.room : c.room // a tab opened later hears of one only
    this.choices.delete(lost); this.moved.delete(lost)
    if (c.room < s.room) { keepKeys(mine); this.toTabs(this.choiceFrame(c.room, this.choice(c.room)!)); return true }
    keepKeys(s.keys)
    this.choices.set(s.room, { on: true, at: s.at, nth: countChoice() })
    switchOff(this, this.store)
    this.seenCollab = this.store.doc.collab = { ...withKeys(c, this.before!), on: false, shared: false }
    void this.moveTo(s.room, s.keys)
    return true
  }

  /** the room that `room` replaced at the first share */
  movedFrom(room: string) { return this.moved.get(room)?.room }

  /** A choice about `room`, which this copy knows under its keys from before the first
   *  share: it takes the new ones, and then does as the choice says. */
  private async moveTo(room: string, sealed: SealedKeys) {
    const old = this.store.doc.collab
    if (!old || old.on !== false || old.room !== sealed.room || !old.ownerPriv || wasReset(room)) return
    const creds = await openKeys(old, sealed)
    if (creds?.room !== room || this.store.doc.collab !== old || old.on !== false || wasReset(room)) return
    this.takeKeys({ creds, sealed })
    this.store.setDirty(true)
    if (this.choice(room)?.on) { this.follow(room); return }
    this.store.emit('doc')
    for (const fn of this.sharingListeners) this.quietly(() => fn(false)) // stopped again already
  }

  /** the choice about `room`, as another tab hears it */
  private choiceFrame(room: string, { on, at }: { on: boolean; at: number }) {
    const keys = this.moved.get(room)
    return { t: 'sharing', a: this.actor, room, on, at, ...(keys ? { keys } : {}) }
  }

  private toTabs(f: Record<string, unknown>) {
    for (const tr of this.transports) if (tr.kind === 'local') tr.send({ ...f, pv: SYNC_V } as unknown as Frame)
  }

  /** What this browser's other tabs say. Never what comes over the relay: nobody else
   *  may switch this copy's sharing. */
  private onTabFrame(f: Frame) {
    const s = f as unknown as SharingFrame
    if (s?.t !== 'sharing') {
      if (f?.t === 'need') delete f.stored // what the room holds is heard from the relay, which checks who says it
      this.onFrame(f, true)
      return
    }
    if (s.pv !== SYNC_V || typeof s.a !== 'string' || s.a === this.actor || typeof s.room !== 'string' || typeof s.on !== 'boolean' || !Number.isSafeInteger(s.at)) return
    if (s.reset === true) {
      noteReset(s.room)
      this.keepReset(s.room, s.at)
      if (this.staysOff()) return
    }
    if (this.tie(s)) return
    if (s.keys && s.keys.room !== s.room && !this.moved.has(s.room) && this.moved.size < 20) this.moved.set(s.room, s.keys)
    const was = this.choice(s.room)
    if (was && (was.at > s.at || (was.at === s.at && (!was.on || s.on)))) return
    this.choices.set(s.room, { on: s.on, at: s.at, nth: countChoice() })
    const c = this.store.doc.collab
    if (c?.room === s.room) this.follow(s.room)
    else if (s.keys?.room === c?.room && s.keys) void this.moveTo(s.room, s.keys)
    // said by a tab that never had the old keys (its file was saved since), and this one has a file from before
    else if (c?.on === false && c.shared === false && c.ownerPriv) void keptKeys(c).then((k) => { if (k?.creds.room === s.room) void this.moveTo(s.room, k.sealed) })
  }

  /** Do as the newest choice says, if this tab does not already. */
  private follow(room: string) {
    const differs = () => {
      const c = this.store.doc.collab, choice = this.choice(room)
      return !!choice && c?.room === room && c.role !== 'audience' && (c.on !== false) !== choice.on && !(choice.on && hasOldKeys(c))
    }
    const tell = (on: boolean) => { for (const fn of this.sharingListeners) this.quietly(() => fn(on)) }
    if (!differs()) return
    if (this.choice(room)!.on) {
      this.enableSharing()
      switchOn(this.store) // the app joins, as for any document that is on
      tell(true)
      return
    }
    const off = () => { if (differs() && !this.choice(room)!.on) { switchOff(this, this.store); tell(false) } }
    if (!this.show) { off(); return }
    // the audience is told first; by then a newer choice may hold, or another document
    void this.endShow().finally(off)
    this.emitShow({ t: 'stopped' })
  }

  /** Mark that the user opted into sharing (a share action, Go live). */
  enableSharing() {
    this.explicitShare = true
  }

  /** Look after what this person writes from here on, and what `note` says they wrote before. */
  private lookAfter(note?: { marks?: unknown; letters?: unknown; by?: unknown }) {
    const here = note && thisBrowser(this.store.doc.docId), other = !!note && (!here || note.by !== here)
    this.own = this.host.words && new OwnWords(this.host.words, {
      item: (n) => this.state.nodeAt(this.store.doc as never, n),
      held: (n, k) => this.state.heldAt(n, k),
      names: () => this.ownLetters?.all() ?? [],
      said: (n, k) => { const r = this.state.regs[`${n} ${k}`], h = this.state.heldAt(n, k); 
        // a node put back: its value stands under the node's stamp, with the parts it had (gridwords.ts takes them if they fit)
        return !r || (r[0] === h[0] && r[1] === h[1]) ? r : [h[0], h[1], undefined, r[3]] },
    })
    this.ownLetters = this.host.words && new OwnLetters({
      toks: (id) => this.state.txt[id]?.toks,
      text: (id) => this.state.textAt(this.store.doc as never, id)?.html,
      born: (id) => ({ line: String(this.state.births[id]), letters: String(this.state.txt[id]?.sd ?? '') }),
      put: (id, html) => this.state.putText(this.store.doc as never, id, html),
      rebase: (b, a, m) => this.host.words!.rebase(b, a, m),
    }, this.actor, note?.letters, other)
    this.own?.load(note?.marks, other)
    // (after Reset access the page still knows of the lines written before)
    if (note) this.fromElsewhere = !!this.ownLetters?.other
    this.wroteHere = false
    const gone = this.host.words?.gone
    this.gone = gone && new GoneWords(gone, { item: (n) => this.state.nodeAt(this.store.doc as never, n), wrote: (l) => this.wroteIn(l), mine: (n) => { const by = this.state.tombs[n]?.[1]; return !!by && (by === this.actor || !!this.ownLetters?.all().includes(by)) } })
    if (note && gone) {
      this.unseen = new Unseen(this.actor, this.clock(), takeAway(this.store.doc))
      // (who was away is told by who was silent; there is no more to say of the connection)
      this.unseen.link(true, this.clock(), Date.now())
    }
  }
  /** this person wrote something, since `lookAfter` */
  private wroteHere = false

  private attach() {
    this.docId = this.store.doc.docId
    const doc = this.store.doc
    // Auto-connect eligibility: a doc that ARRIVED carrying collab creds may go
    // live on open, if they are switched on (`collab.on`, sharingOn). They are
    // minted switched OFF, and only sharing switches them on, so a file that was
    // merely saved stays off the relay. Files saved before 2026-12 were minted
    // switched on, shared or not, and still join: the two cannot be told apart.
    // A doc we mint creds for right now is not eligible until the user shares it
    // (enableSharing). "Nothing phones home unless you ask".
    this.seenCollab = doc.collab
    this.sharingOpen = false
    this.bornWithCollab = !!doc.collab
    this.explicitShare = false
    // credentials are minted AT CREATION, switched off: any copy saved after
    // somebody shares the document can join. Minting is async now (the writer
    // keypair) — fine because a freshly-minted doc is never auto-connected, so
    // the sub-frame gap before collab lands touches nothing. See eligibility.
    if (!doc.collab) void this.ensureCollab()
    const saved = doc.collab?.sync
    if (saved && saved.v === SYNC_V) {
      // this file was saved during/after a shared session: restore the CRDT
      // state so our offline edits carry real registers, remote replay
      // dedups by version vector, and a state-based snapshot exchange can
      // merge the fork BOTH ways (see docs/collab-design.md)
      this.state = this.host.engine.fromJSON(this.actor, JSON.parse(JSON.stringify(saved)))
      this.forkPending = true
      this.carriesForkState = true
    } else {
      // no saved state, or state from the pre-composite-key era (v1) — that
      // scheme collapsed same-id-on-many-slides, so it is discarded and the
      // file joins as a never-synced adopt (deterministic keys from the doc)
      this.state = new this.host.engine(this.actor)
    }
    this.state.adopt(doc)
    // the file's private note of them: read, and out of the document that others may be sent
    const note = doc.collab?.own as { marks?: unknown; letters?: unknown; by?: unknown } | undefined
    if (doc.collab && 'own' in doc.collab) delete doc.collab.own
    this.lookAfter(note ?? {})
    this.shadow = JSON.stringify(doc)
    this.log = []
    this.roomVV = {}
    this.roomLack = undefined
    this.roomQ = -1
    this.roomIsOurs = this.forceStore = false
    this.tooLargeAt = 0
    this.owed.clear()
    if (this.owedTimer) { clearTimeout(this.owedTimer); this.owedTimer = null }
    if (this.storeTimer) { clearTimeout(this.storeTimer); this.storeTimer = null }
    if (this.lookTimer) { clearTimeout(this.lookTimer); this.lookTimer = null }
    if (this.answerTimer) { clearTimeout(this.answerTimer); this.answerTimer = null }
    this.asked.clear()
    this.wanted.clear()
    this.sentAgain.clear()
    this.sentAgainSize = 0
    if (this.sayTimer) { clearTimeout(this.sayTimer); this.sayTimer = null }
    this.lost.clear()
    this.logChanges++
    this.peersMap.clear()
    this.proofs.reset()
    this.proofGen++
    // a new open: the identity this copy used and every peer's are forgotten;
    // the app asks whoami again for this document (consent is per open)
    this.ids.reset()
    this.clearIdentity()
    this.emitPeers()
    this.dropShow()
    for (const tr of this.transports) tr.close()
    // An audience copy is a reader of the show and nothing else: next to the deck itself
    // in one browser, it must neither hear the room's edits nor hand on the show's `view`.
    this.transports = doc.collab?.role === 'audience' ? [] : [new BroadcastTransport(this.docId, (f) => this.onTabFrame(f))]
    for (const mk of this.makeExtraTransports) this.transports.push(mk(this.docId, (f) => this.onFrame(f)))
    this.hello() // announces + (for restored forks) broadcasts the state snapshot
    if (this.heartbeat) clearInterval(this.heartbeat)
    this.heartbeat = window.setInterval(() => {
      this.pushPresence()
      this.sweepPeers()
    }, HEARTBEAT_MS)
  }

  /** Mint collab credentials (incl. the writer keypair) for a doc created
   *  without them. Direct mutation (no undo entry), guarded against a race with
   *  a real collab arriving via loadDoc. */
  private async ensureCollab() {
    if (this.store.doc.collab) return
    const creds = await mintCollab()
    if (!this.store.doc.collab) this.store.doc.collab = creds
  }

  /** register a factory for an additional transport (online relay) and connect it */
  addTransport(mk: (docId: string, onFrame: (f: Frame) => void) => Transport): Transport {
    this.makeExtraTransports.push(mk)
    this.roomVV = {} // another room, or another time
    this.roomLack = undefined
    this.roomQ = -1
    this.roomIsOurs = false
    const tr = mk(this.docId, (f) => this.onFrame(f))
    this.transports.push(tr)
    this.sendPresence({ t: 'hello', a: this.actor, ...this.have, p: this.presence() })
    return tr
  }

  removeTransport(tr: Transport) {
    if (tr === this.showTransport()) this.dropShow()
    tr.close()
    this.transports = this.transports.filter((x) => x !== tr)
    this.makeExtraTransports = []
  }

  get transportKinds(): string[] {
    return this.transports.map((t) => t.kind)
  }

  // --- local mutations → ops ----------------------------------------------

  private onLocalChange() {
    // (a view may write while it is told of what came: a text that was open there, left for it. That is this person's, and goes out)
    if (this.applying && !(this.store as { announcingLocal?: boolean }).announcingLocal) return
    this.newCollab()
    if (this.store.doc.docId !== this.docId) {
      // replaceDoc / loadDoc swapped in a different document — re-key
      this.attach()
      return
    }
    if (this.diffTimer) return
    this.diffTimer = window.setTimeout(() => {
      this.diffTimer = null
      this.flush()
    }, DIFF_DEBOUNCE_MS)
  }

  /** diff now (also called before presence-relevant transitions) */
  /**
   * Assets too large for an op (docs/blob-offload.md) are uploaded to the
   * relay's blob store and published as a small `blobs.<key>` reference, which
   * IS small enough to sync. Runs after a local edit; the reference lands on
   * the next flush like any other change.
   *
   * TWO rules pick what to offload — see assetsToOffload: anything over
   * BLOB_INLINE_MAX (too big for an op), AND, when the inline TOTAL runs past
   * INLINE_TOTAL_MAX, the largest inline assets until it is back under, so a
   * deck of fifty 50 KB icons (none over 64 KB alone) does not sum past the
   * snapshot/frame ceiling.
   *
   * The bytes are always cached locally even when the upload fails, because
   * the cache is per-ORIGIN: same-machine tabs syncing over BroadcastChannel
   * resolve from it with no relay involved at all.
   */
  private async offloadAssets() {
    // ONE PASS AT A TIME. flush() calls this after every local edit — every
    // 90 ms during a drag — and a pass awaits a whole upload. Without the latch,
    // each flush that landed while a large asset's PUT was still in flight
    // HEAD-checked it (404: not stored yet) and PUT it again, so one picture
    // became a burst of concurrent writes to ONE object key. R2 refuses
    // concurrent writes to a key, and the relay answered each refusal with a
    // 500. A flush during a pass asks for one more pass when this one ends.
    if (this.offloading) { this.offloadAgain = true; return }
    this.offloading = true
    try {
      do {
        this.offloadAgain = false
        await this.offloadPass()
      } while (this.offloadAgain)
    } finally {
      this.offloading = false
    }
  }

  private offloading = false
  private offloadAgain = false
  /** Per asset key: not before `at`, after `n` failures. A failed upload used
   *  to be retried on the very next edit, indefinitely. */
  private offloadHold = new Map<string, { at: number; n: number }>()
  /** the room the holds above were earned in */
  private offloadRoom: string | null = null
  /** How long one upload (HEAD + PUT) may take before it is aborted. Generous:
   *  an 8 MB asset on a slow link must still finish. An instance field so a rig
   *  can shorten it. */
  offloadPutTimeoutMs = OFFLOAD_PUT_TIMEOUT_MS

  private async offloadPass() {
    const doc = this.store.doc
    const assets = doc.assets ?? {}
    const entries = Object.entries(assets)
      .filter(([k, v]) => typeof v === 'string' && !doc.blobs?.[k])
      .map(([k, v]) => ({ key: k, len: (v as string).length, offloadable: dataUriToBytes(v as string) !== null }))
    const picks = assetsToOffload(entries, BLOB_INLINE_MAX, INLINE_TOTAL_MAX)
    if (!picks.size) return
    const src = this.blobSource()
    // An upload sent before the socket finished `ready` goes out with the room
    // token instead of the write ticket, and a ticket-latched room 403s it.
    // Bounded: a relay that never answers must not wedge the latch above.
    if (src?.tr.writeReady) {
      const ready = await Promise.race([
        src.tr.writeReady().then(() => true),
        new Promise<boolean>((r) => setTimeout(() => r(false), OFFLOAD_READY_WAIT_MS)),
      ])
      if (!ready) return // the next edit tries again
    }
    // Credentials from the transport that became ready, not whichever one
    // blobCreds() finds now: a transport swapped during the wait would hand
    // over a room token that is not yet allowed to write.
    const creds = src ? ((src.tr as { blobCreds?: () => BlobCredsT | null }).blobCreds?.() ?? null) : null
    // A different room (rotation, rejoin) starts every asset afresh: a hold
    // earned against the old room says nothing about the new one.
    if (creds && creds.room !== this.offloadRoom) {
      this.offloadHold.clear()
      this.offloadRoom = creds.room
    }
    for (const k of picks) {
      const parsed = dataUriToBytes(assets[k] as string)
      if (!parsed) continue // offloadable was true, but be defensive
      if (encodedSize(parsed.bytes.length) > MAX_BLOB) {
        this.notify('blob-too-large', k)
        continue
      }
      if (!creds) continue // no relay yet; retry on the next edit
      const hold = this.offloadHold.get(k)
      if (hold && Date.now() < hold.at) continue
      // ABORTED, not merely raced: a PUT that never answers (a half-open socket
      // after sleep or a network change) would otherwise hold the single-flight
      // latch for the rest of the session, and a timer that only stopped
      // waiting would free the latch with the old PUT still in flight, which is
      // the concurrent same-key write all over again. Aborting ends the request
      // and lands in the 'network' backoff below.
      const ac = new AbortController()
      const timer = setTimeout(() => ac.abort(), this.offloadPutTimeoutMs)
      const res = await putBlob(
        { base: creds.base, room: creds.room, tok: creds.tok }, creds.rawKey, parsed.bytes, ac.signal,
      ).finally(() => clearTimeout(timer))
      if (!res.ok) {
        // 'unsupported' = relay has no blob storage. Not an error: small assets
        // still inline, and same-origin tabs resolve from the local cache.
        if (res.reason !== 'unsupported') this.notify(`blob-${res.reason}`, k)
        // Back off this asset: doubling from 5 s to 5 min. 'room-full' and
        // 'too-large' are permanent for the room, so they wait the longest.
        const n = (hold?.n ?? 0) + 1
        const wait = res.reason === 'room-full' || res.reason === 'too-large'
          ? OFFLOAD_HOLD_MAX_MS
          : Math.min(OFFLOAD_HOLD_MS * 2 ** (n - 1), OFFLOAD_HOLD_MAX_MS)
        this.offloadHold.set(k, { at: Date.now() + wait, n })
        continue
      }
      this.offloadHold.delete(k)
      this.store.commit(() => {
        const d = this.store.doc
        ;(d.blobs ??= {})[k] = { key: res.key, mime: parsed.mime, size: parsed.bytes.length }
      })
    }
  }

  /**
   * The other direction: a peer published a reference we have no bytes for.
   * Fetch, decrypt and materialise it into `assets` so the renderer can use it
   * exactly as if it had arrived inline.
   *
   * A blob that never arrives leaves the asset ABSENT rather than blank —
   * `assetRef()` in render.ts resolves a missing key to '', which the UI shows
   * as a visibly empty element. Silent-but-wrong is the failure mode we are
   * avoiding everywhere in this system.
   */
  private async resolveBlobs() {
    const doc = this.store.doc
    const refs = doc.blobs ?? {}
    const creds = this.blobCreds()
    for (const [k, ref] of Object.entries(refs)) {
      if (typeof ref?.key !== 'string' || typeof ref.mime !== 'string') continue // and try the rest
      if (doc.assets?.[k]) continue // already have the bytes
      if (this.fetching.has(ref.key)) continue
      this.fetching.add(ref.key)
      try {
        // cache-first, so same-origin tabs need no relay at all
        const bytes = creds
          ? await getBlob({ base: creds.base, room: creds.room, tok: creds.tok }, creds.rawKey, ref.key)
          : null
        if (!bytes) { this.notify('blob-unavailable', k); continue }
        // Land the materialised asset the way a REMOTE OP does — mutate the doc
        // and emit the store's change events, NOT store.commit. A read-only
        // live-viewer copy no-ops commit (store.readOnly), so going through it
        // left relay-offloaded images blank for readers; assets are local
        // content-addressed bytes (never an op), so the differ sends nothing
        // either way and the shadow needs no update.
        const d = this.store.doc
        ;(d.assets ??= {})[k] = bytesToDataUri(bytes, ref.mime)
        for (const ev of this.host.changeEvents) this.store.emit(ev)
        this.projectToAudience()
      } finally {
        this.fetching.delete(ref.key)
      }
    }
  }

  private fetching = new Set<string>()
  /** set by the editor when an online transport exists */
  /** Credentials the blob layer needs, taken from whichever transport can
   *  reach a relay.
   *
   *  Resolved ON DEMAND, deliberately. The obvious shape — a hook assigned when
   *  the online transport connects — is what shipped broken: nothing ever
   *  assigned it, so `creds` was always null, every upload was skipped by the
   *  `if (!creds) continue` guard, and the whole offload was inert with no
   *  error anywhere. Transports are also torn down and rebuilt on reconnect and
   *  on rejoin, so even a correctly-assigned hook goes stale. Asking the live
   *  transport list each time cannot drift. */
  private blobCreds(): { base: string; room: string; tok: string; rawKey: Uint8Array } | null {
    return this.blobSource()?.creds ?? null
  }
  /** The transport that can reach a relay, with its credentials right now. */
  private blobSource(): { tr: Transport; creds: { base: string; room: string; tok: string; rawKey: Uint8Array } } | null {
    for (const tr of this.transports) {
      const f = (tr as { blobCreds?: () => { base: string; room: string; tok: string; rawKey: Uint8Array } | null }).blobCreds
      if (typeof f !== 'function') continue
      const c = f.call(tr)
      if (c) return { tr, creds: c }
    }
    return null
  }
  private notify(code: string, detail?: string) {
    // routed through the existing notice channel so the editor can toast it
    try { (this as unknown as { noticeFn?: (c: string, d?: string) => void }).noticeFn?.(code, detail) } catch { /* none */ }
  }

  flush() {
    if (this.applying) return
    const was = this.shadow, before = JSON.parse(was) as SyncDoc, clock = this.clock()
    let ops: Op[]
    try {
      ops = this.state.diff(before, this.store.doc, { text: true, places: true, prev: true, parked: this.parked.splice(0), lost: this.lost, names: (n, k, was, v) => this.own?.nameParts(n, k, was, v), back: (n, item) => this.own?.putBack(n, item) ?? [], going: (id) => this.ownLetters?.going(id, this.state.textAt(before as never, id)?.html ?? '') })
    } catch (err) {
      this.recoverFromDiffFailure(err)
      this.projectToAudience()
      return
    }
    if (ops.length) { this.wroteHere = true; this.unseen?.tick(clock, Date.now()); this.onWrites?.(clock) }
    if (ops.length) try { this.own?.wrote(ops, DOC_NODE, (n) => this.state.nodeAt(before as never, n), this.undoing) } catch (err) { console.error('[bento-sync] looking after words failed', err) }
    // the edit itself goes out whatever happens here
    if (ops.length) try { this.state.untie(this.store.doc, ops) } catch (err) { console.error('[bento-sync] order repair failed', err) }
    this.shadow = JSON.stringify(this.store.doc)
    if (this.tooLargeAt && !this.tooLarge) { this.tooLargeAt = 0; this.storeSoon() } // made smaller: once more
    // A slide this copy just (re)inserted gets back the elements others added
    // to it while it was deleted here (crdt.ts restoreLimbo). They are other
    // copies' content, already theirs everywhere else: no op, a remote-style
    // redraw, and the shadow moves with them so no later flush sends them.
    const reborn = ops.flatMap((o) => (o.op === 'ins' && o.kind === 'slide' ? [o.id] : []))
    if (reborn.length) this.restoreReborn(reborn)
    // Any large asset the differ just skipped needs its bytes offloaded; the
    // resulting reference syncs on the next flush like an ordinary change.
    void this.offloadAssets()
    if (!ops.length) {
      if (this.showCfg && this.shadow !== was) this.projectToAudience() // such an asset
      return
    }
    this.lookForPictures()
    for (const k of this.usedAgain(before, ops)) ops.push(...this.state.resendAsset(this.store.doc, k))
    this.log.push(...ops)
    this.logChanges++
    this.broadcast({ t: 'ops', a: this.actor, ops })
    if (this.showCfg) this.projectToAudience(ops)
  }

  private restoreReborn(ids: string[]) {
    const view = this.host.captureView?.()
    let changed = false
    // if it stopped partway, what it did restore must still reach the shadow
    try { changed = this.state.restoreLimbo(this.store.doc, ids) } catch (err) { changed = true; console.error('[bento-sync] limbo restore failed', err) }
    if (!changed) return
    this.applying = true
    try { this.afterRemoteChange(true, view) } finally { this.applying = false }
  }

  /**
   * A differ bug must not WEDGE the session. The shadow is only advanced after
   * a successful diff, so an uncaught throw here poisons every later flush:
   * the same delta is re-diffed, throws again, and nothing syncs for the rest
   * of the session — on any slide, not just the element that broke. That
   * amplifier is what turned the ~200KB-text stack overflow (fixed in crdt.ts:
   * splice-without-spread) into total, silent collab failure. The trigger is
   * gone; the amplifier stays armed for the next differ bug, so disarm it.
   *
   * Recovery, best-effort in this order:
   *  - Advance the shadow past the poison delta. Re-diffing it would just
   *    re-throw, and a wedged differ is strictly worse than one lost delta.
   *  - Ship a state snapshot. diff() mints ops and advances its registers as
   *    it goes, so a mid-diff throw leaves some changes stamped but never
   *    broadcast — they now live only in our doc VALUES. That is exactly the
   *    offline-fork case, and a snapshot is how those travel (see hello()).
   *    forkPending re-sends it on the next reconnect too.
   *
   * Deliberately not a SyncNotice: those name conditions a user can act on
   * (too large, room full). This path is a bug — console is the right surface.
   */
  private recoverFromDiffFailure(err: unknown) {
    console.error('[bento-sync] diff failed; recovering via snapshot', err)
    this.shadow = JSON.stringify(this.store.doc)
    this.forkPending = true
    this.carriesForkState = this.forceStore = true
    try {
      // snapshotPair() rather than this.snapshot() — that calls flush(), and
      // flush() is our caller
      this.broadcast({ t: 'snap', a: this.actor, ...this.snapshotPair() })
    } catch (e2) {
      // snapshot itself failed (state unserializable) — the shadow is still
      // advanced, so editing continues and the next reconnect retries
      console.error('[bento-sync] snapshot recovery failed', e2)
    }
  }

  // --- remote frames --------------------------------------------------------

  private onFrame(f: Frame, tab = false) {
    if (f.pv !== SYNC_V || typeof f.a !== 'string') return // old-protocol frame (bare-id keys) — ignore
    if (f.a === this.actor) return
    switch (f.t) {
      case 'hello': {
        const newcomer = !this.peersMap.has(f.a)
        if (newcomer) this.lookForPictures(true)
        this.notePresence(f.a, f.p, f.kp, f)
        // answer so the newcomer learns us + catch them up from our log,
        // AND tell them our vv so ops they minted before connecting (which
        // nothing else would push) flow back to us — need→ops terminates
        this.pushPresence()
        // a tab opened since, from the file as it was. The time is the choice's own, so
        // this never undoes a later one
        const { room = '', on } = this.store.doc.collab ?? {}
        for (const [r, at] of this.resets.get(this.docId) ?? []) this.toTabs(this.resetFrame(r, at))
        for (const [r, ch] of this.choices) this.toTabs(this.choiceFrame(r, ch))
        if (!this.choices.has(room) && room && on !== false && !this.sharingOpen) this.toTabs({ t: 'shared', a: this.actor, room })
        this.send({ t: 'need', a: this.actor, ...this.have })
        // answered like a `need`: the same request is not answered again soon
        const missing = this.state.missingFor(this.log, f.vv, f.lack)
        if (missing.length && this.isNew(`${f.a} ${this.logChanges} ${JSON.stringify([f.vv, f.lack])}`)) this.send({ t: 'ops', a: this.actor, ops: missing })
        // A fork's offline contributions aren't in the log — the log catch-up
        // above can't convey them. We snapshot them ONCE at our own hello, which
        // a peer that joins LATER misses; re-send to each genuinely new peer so
        // a same-machine tab opened later (BroadcastChannel has no replay) still
        // merges our fork. Online peers also get it from the relay snapshot; the
        // merge is idempotent, so a duplicate is harmless.
        if (newcomer && this.carriesForkState) {
          const s = this.snapshot()
          this.send({ t: 'snap', a: this.actor, doc: s.doc, state: s.state })
          this.paidAt = Date.now()
        } else this.owe(f.a, f.vv, f.lack, tab)
        break
      }
      case 'ops':
        this.applyRemote(f.ops)
        break
      case 'need': {
        if (f.pictures) { this.answerPictures(f.pictures); break } // asks for nothing else
        const missing = this.state.missingFor(this.log, f.vv, f.lack)
        if (missing.length && this.isNew(`${f.a} ${this.logChanges} ${JSON.stringify([f.vv, f.lack])}`)) this.send({ t: 'ops', a: this.actor, ops: missing })
        this.owe(f.a, f.vv, f.lack, tab)
        if (typeof f.stored === 'number' && f.vv && typeof f.vv === 'object' && this.roomHolds(f.vv, f.lack, f.stored)) this.storeSoon()
        break
      }
      case 'p':
        this.notePresence(f.a, f.p, f.kp, f)
        break
      case 'idq':
        this.answerIdq(f)
        break
      case 'snap':
        // they got it too, if they heard it the same way: a tab beside this one tells nobody else
        for (const o of this.owed.values()) if (o.tab === tab) this.covers(o, f.state)
        this.applySnapshot(f.doc, f.state)
        break
      case 'shared': {
        // the other tab is live because its file is: only for the same file, by its room,
        // that nobody has shared in this tab, nor stopped
        const c = this.store.doc.collab
        if (c?.on !== false || c.shared !== false || this.choices.has(c.room) || hasOldKeys(c)) break
        if (f.room !== c.room) {
          // or by the keys it was shared with from this browser, when this tab has a file from before
          if (c.ownerPriv) void keptKeys(c).then((k) => {
            if (k?.creds.room !== f.room || this.store.doc.collab !== c || c.on !== false || c.shared !== false || this.choices.has(f.room)) return
            this.takeKeys(k)
            this.enableSharing()
            switchOn(this.store)
          })
          break
        }
        c.on = true
        delete c.shared
        this.enableSharing()
        this.store.setDirty(true)
        this.store.emit('doc') // the app joins, as for any document that is on
        break
      }
      case 'bye': {
        // behind any beat from this actor still being judged, or it would return
        const gen = this.proofGen
        void this.proofs.queue(f.a, () => {
          if (gen !== this.proofGen) return
          this.proofs.drop(f.a)
          void this.ids.drop(f.a)
          this.peersMap.delete(f.a)
          this.emitPeers()
        })
        break
      }
    }
  }

  private recent = new Map<string, number>()
  private isNew(key: string): boolean {
    const now = Date.now(), last = this.recent.get(key)
    if (last !== undefined && Math.abs(now - last) < NEED_REPEAT_MS) return false
    if (this.recent.size > 20) this.recent.clear() // a key holds a whole vv
    this.recent.set(key, now)
    return true
  }

  applyRemote(ops: Op[]) {
    // nothing else may be logged: every later batch and catch-up reads the log
    ops = ops.filter(isOp)
    if (this.host.namesPictures) this.countAgain(ops.filter((o) => o.s > (this.state.vv[o.a] ?? 0)))
    // make sure our own pending edits are diffed first (they pre-date the
    // remote batch locally; LWW settles the rest)
    this.flush()
    for (const op of ops) if (!this.log.some((o) => o.a === op.a && o.s === op.s)) this.logChanges += this.log.push(op)
    this.applying = true
    const gapped = !!this.state.gapKey
    // Before the document moves, not after: see captureView on the host shape.
    const view = this.host.captureView?.()
    try {
      this.own?.hear(ops, DOC_NODE)
      this.ownLetters?.before(this.state.comings([...ops, ...this.state.waiting()]))
      const dels = this.gone ? [...ops, ...this.state.waiting()].filter((o) => o.op === 'del' && o.a !== this.actor) : []
      if (dels.length) this.mayGo([...new Set(dels.map((o) => o.a))])
      const res = this.state.apply(this.store.doc, ops)
      if (dels.length) this.went()
      if (res.changed) this.putBack()
      if (res.changed) this.afterRemoteChange(res.structure, view)
    } finally {
      this.applying = false
    }
    // While presenting, a CO-PRESENTER's edits arrive here, not through flush,
    // so they must be projected onto the aud stream too — otherwise the
    // audience sees another writer's changes only at the next checkpoint. Only
    // the presenter has a show config, so this fires for it alone; the audience
    // (which reaches applyRemote via applyShowOps) has none and re-projects
    // nothing. With a gap before, more than these may have been applied.
    if (this.showCfg) this.projectToAudience(ops, gapped)
    if (this.state.gapKey && this.isNew(this.state.gapKey)) {
      this.send({ t: 'need', a: this.actor, ...this.have })
    }
  }

  /** The engine's clock now: a letter written later has a later one. */
  clock(): number { return this.state.lamport }
  /** The lines these writers wrote in from their clocks on, by blockKey: the
   *  words, place by place, or null where the line as a whole is theirs. `values`:
   *  also a value that travels as one, whoever's words are in it. */
  wroteSince(list: readonly Since[], values = true): Map<string, string[] | null> {
    const out = new Map<string, string[] | null>()
    const said = this.host.words?.said ?? new Set<string>(), SEP = '\u001f', whole = !!this.host.words?.gone
    // (where a slide or a page is told of as well, what somebody wrote in it itself counts)
    const place = (k: string): boolean => k.includes(SEP) || (whole && k !== DOC_NODE)
    const after = (l: number, a: string): boolean => list.some((s) => s.a === a && l > s.c)
    if (!list.some((s) => s.a !== this.actor || s.c < this.state.lamport)) return out
    for (const [k, r] of Object.entries(this.state.births)) if (place(k) && after(r[0], r[1])) out.set(k, null)
    for (const [k, r] of Object.entries(this.state.regs)) {
      const cut = k.lastIndexOf(' '), key = k.slice(0, cut)
      if (said.has(k.slice(cut + 1)) && place(key) && after(r[0], r[1]) && (values || !this.host.words?.keys.has(k.slice(cut + 1)))) out.set(key, null)
    }
    for (const [k, x] of Object.entries(this.state.txt)) {
      if (!k.includes(SEP) || out.has(k)) continue
      const words = wordsOf(x.toks.filter((l) => !l.d).map((l) => { const [c, a] = l.id.split('.'); return { t: l.t, mine: !!a && after(Number(c), a) } }))
      if (words.length) out.set(k, words)
    }
    return out
  }

  /** …for what goes as a whole: this person's words, each with the value it stood in; null: they put all of it in. */
  private wroteIn(list: readonly Since[]): Map<string, Said[] | null> {
    const out = new Map([...this.wroteSince(list, false)].map(([k, l]) => [k, l && l.map((v): Said => ({ v }))]))
    for (const [k, l] of this.own?.since((r) => list.some((s) => s.a === r[1] && r[0] > s.c)) ?? []) if (k !== DOC_NODE && out.get(k) !== null) out.set(k, [...out.get(k) ?? [], ...l])
    return out
  }
  /** This person's edits got their numbers; the clock until then. For an app that has an `Unseen` of its own. */
  onWrites: ((clock: number) => void) | null = null
  private gone: GoneWords | undefined
  private unseen: Unseen | undefined
  /** Places somebody deleted with words of this person's in them, perhaps without having seen those. */
  onGone: ((places: GonePlace[]) => void) | null = null
  /** Before something is taken in that may delete. `by`: whose edits; none for a whole copy. */
  private mayGo(by: readonly string[]): void {
    if (!this.gone || !this.unseen || this.store.readOnly) return
    this.unseen.peers(this.peersMap.values(), this.clock(), Date.now())
    this.gone.before((by.length ? by : [undefined]).flatMap((a) => this.unseen!.since(a, this.clock(), Date.now())))
  }
  private went(): void {
    const l = this.gone?.after() ?? []
    if (l.length) queueMicrotask(() => this.onGone?.(l.map((g) => ({ ...g, ...(this.fromElsewhere && { other: true as const }) }))))
  }

  private own: OwnWords | undefined
  /** what is being sent is an undo or a redo: the app says so */
  protected undoing = false
  private ownLetters: OwnLetters | undefined
  /** Will letters of this person's go into that line again in a moment? */
  willMend(node: string): boolean { return !!this.ownLetters?.waits(node) }
  /** Was some of what is looked after written in another browser? Whoever sits here may not be who wrote it. */
  fromElsewhere = false
  /** Lines that somebody put back without the letters this person had typed in them, and otherwise than they were. */
  onLettersLost: ((lines: Missing[]) => void) | null = null
  /** Where words of this person's were replaced: what stands there now (ownwords.ts). */
  lostNow(l: LostWords): PlaceNow | undefined { return l.node in this.state.limbo ? undefined : this.own?.place(l) }
  /** What the parts of that value are called, if its writer said (gridwords.ts). */
  partsOf(node: string, k: string): string[] | undefined { return this.state.regs[`${node} ${k}`]?.[3] }
  /** …and theirs go in again there. Called inside an edit of the app's. */
  mendWords(l: readonly LostWords[]): LostWords[] { return this.own?.mend(l.filter((x) => !(x.node in this.state.limbo))) ?? [] }
  /** Words of this person's that somebody replaced with others, not having seen them. */
  onWordsLost: ((lost: LostWords[]) => void) | null = null

  /**
   * Whatever goes in again goes in here, and out as an edit at once. What the engine keeps of a deleted page is in no document: what
   * is put in there is said against what it was. Did any of it go in?
   */
  private putIn(put: ReadonlyArray<() => unknown>): boolean {
    const was = Object.entries(this.state.limbo).map(([id, el]): [string, string] => [id, JSON.stringify(el)])
    let some = false
    try { for (const p of put) if (p() !== false) some = true } finally { this.parked = was; this.flush() }
    return some
  }
  private parked: Array<[node: string, was: string]> = []

  /**
   * What came lacks something this person wrote, and nobody meant it to (ownwords.ts): it goes in again, as an edit of this
   * copy's own, before anybody is told that the document changed. So the page is drawn once, and undo knows of nothing.
   */
  private putBack(): void {
    if (!this.own || this.store.readOnly) return
    try {
      const { put, lost } = this.own.look(), lines = this.ownLetters?.after()
      put.push(...lines?.now ?? [])
      if (lines?.lost.length) this.onLettersLost?.(lines.lost)
      // another window of this person's may put the same letters back: one after the other, and none twice
      const turn = [this.actor, ...this.peersMap.keys()].sort().indexOf(this.actor) + 1
      for (const p of lines?.later ?? []) setTimeout(() => { this.flush(); if (!this.store.readOnly && this.putIn([p])) { this.store.setDirty(true); for (const ev of this.host.changeEvents) this.quietly(() => this.store.emit(ev)) } }, turn * 1500)
      if (put.length) {
        this.shadow = JSON.stringify(this.store.doc)
        this.applying = false
        try { this.putIn(put) } finally { this.applying = true }
      }
      if (lost.length) queueMicrotask(() => this.onWordsLost?.(lost))
    } catch (err) { console.error('[bento-sync] putting words back failed', err) }
  }

  private afterRemoteChange(structure: boolean, view?: unknown) {
    void this.resolveBlobs()
    this.lookForPictures()
    const store = this.store
    // A delete-everything race can leave a document with no content at all,
    // which no editor can render. What "empty" means and what repairs it are
    // the app's to say.
    if (this.host.heal()) {
      // mint the repair as a local op so every replica converges on ONE
      // healer's version (LWW keeps all healers'; harmless duplicates)
      this.applying = false
      this.flush()
      this.applying = true
    }
    let selChanged = false
    this.quietly(() => { selChanged = this.host.clampView(view) })
    this.shadow = JSON.stringify(store.doc)
    store.doc.modified = new Date().toISOString()
    store.setDirty(true)
    for (const ev of this.host.changeEvents) this.quietly(() => store.emit(ev))
    if (structure) for (const ev of this.host.structureEvents) this.quietly(() => store.emit(ev))
    if (selChanged) this.quietly(() => store.emit('selection'))
  }

  /** A view that throws while redrawing must not stop sync. */
  private quietly(fn: () => void) {
    try { fn() } catch (err) { console.error('[bento-sync] a view failed', err) }
  }

  // --- presence -------------------------------------------------------------

  private presence(): PresenceInfo {
    // key-bound identity (v2): which key this copy signs with + its capability.
    // The device key is minted by the transport on first connect; until then a
    // member's pub is simply absent from presence (it fills in on reconnect).
    const c = this.store.doc.collab
    let pub: string | undefined
    let role: 'owner' | 'editor' | 'viewer' | undefined
    if (c) {
      if (c.role === 'reader') role = 'viewer'
      else if (c.v === 2 && c.ownerPriv) { role = 'owner'; pub = c.owner }
      else if (c.v === 2 && c.invite) {
        role = 'editor'
        // the identity this page resolved first; the stored pubkey otherwise
        pub = cachedMemberPub(this.store.doc.docId) ??
          lsJson<{ pub?: string } | null>(`bento-member-${this.store.doc.docId}`, null)?.pub
      } else if (c.writerPriv) { role = 'editor'; pub = c.writerPub }
    }
    const where = this.host.presence()
    return {
      ...this.nameFields(false), // sendPresence puts the address in, beside its proof
      color: actorColor(this.actor),
      // `slide` is the WIRE name and is frozen — deployed clients and the
      // relay both read it. It means "where this person is", which for a word
      // processor is a block rather than a slide.
      slide: where.at,
      sel: where.sel,
      ...(this.editingEl ? { editing: this.editingEl } : {}),
      ...(pub ? { pub } : {}),
      ...(role ? { role } : {}),
      ...(typeof document !== 'undefined' && document.hidden ? { away: true } : {}),
    }
  }

  /**
   * The address that stands in for a name nobody typed: this person's bento/id, and only while they use it here. Not
   * before whoami answered, not once it is withdrawn, and not while the host refuses to sign for them. For showing
   * only: it is never stored as their name and never written into the document.
   */
  addressAsName(): string | null {
    const me = this.idSelf
    return me && !(this.idIk === null && this.idRetryAt) && me.address || null
  }

  /** The name the others see: the typed one, else the address (addressAsName), else 'Guest'. */
  myName(): string {
    return typedName() || this.addressAsName() || 'Guest'
  }

  /** The name of one outgoing frame. The address goes only with the proof of it: on a frame that carries one. */
  private nameFields(proven: boolean): { name: string; unnamed?: true } {
    const typed = typedName(), address = proven && !typed ? this.addressAsName() : null
    return address ? { name: address, unnamed: true } : { name: typed || 'Guest' }
  }

  /** canvas hooks this while a text element is being edited (M3 presence) */
  setEditing(elId: string | undefined) {
    if (this.editingEl === elId) return
    this.editingEl = elId
    this.pushPresence()
  }

  private pushPresence() {
    this.sendPresence({ t: 'p', a: this.actor, p: this.presence() })
  }

  /** The key this copy can prove, when it names one in presence. */
  private proofSigner(): { pub: string; priv: string } | null {
    const c = this.store.doc.collab
    if (!c || c.role === 'reader') return null
    if (c.v === 2 && c.owner && c.ownerPriv) return { pub: c.owner, priv: c.ownerPriv }
    if (c.v === 2 && c.invite) return cachedMemberIdentity(this.store.doc.docId) ?? null
    if (c.writerPub && c.writerPriv) return { pub: c.writerPub, priv: c.writerPriv }
    return null
  }

  private signKey(priv: string): Promise<CryptoKey | null> {
    let k = this.signKeys.get(priv)
    if (!k) {
      k = importSignKey(priv).catch(() => null)
      this.signKeys.set(priv, k)
    }
    return k
  }

  /**
   * Send a presence frame, with a key proof when this copy holds the key its
   * presence names. Frames stay in order: one still being signed holds back
   * the ones after it. A copy with nothing to prove sends at once, as before.
   */
  private sendPresence(frame: HelloFrame | PresFrame) {
    const s = frame.p.pub ? this.proofSigner() : null
    const room = roomIdOf(this.store.doc.collab?.room)
    const signable = !!s && s.pub === frame.p.pub && !!room
    const identity = !!this.idSelf && !!room
    if (!signable && !identity && this.presPending === 0) { this.send(frame); return }
    const gen = this.proofGen
    this.presPending++
    this.presQueue = this.presQueue.then(async () => {
      let out: HelloFrame | PresFrame = frame
      try {
        const key = signable ? await this.signKey(s!.priv) : null
        if (key) {
          const t = Math.max(Date.now(), this.lastProofT + 1)
          this.lastProofT = t
          out = { ...frame, kp: await signProof(key, room!, this.actor, s!.pub, t) }
        }
      } catch { /* unsigned: still presence, just not proven */ }
      if (identity) {
        try { out = { ...out, ...(await this.identityFields(room!, frame.t === 'hello')) } } catch { /* no identity this beat */ }
        out = { ...out, p: { ...out.p, ...this.nameFields(!!out.ik) } }
      }
      if (gen === this.proofGen) this.send(out)
    }).finally(() => { this.presPending-- })
  }

  // --- identity in presence (idproof.ts) -------------------------------------

  /** How long the agent gets to sign a possession proof before a beat goes without one. */
  static ID_SIGN_TIMEOUT_MS = 3_000
  /** An answer to an ask is sent at most this often; asks inside it share one answer. */
  static ID_ANSWER_COOLDOWN_MS = 5_000
  /** A possession proof is re-signed once this old; after a refused or failed one (or a
   *  whoami asked again), nothing new is asked for before this long. A static so rigs
   *  can shorten it; peers' acceptance windows (idproof.ts) do not read it. */
  static ID_REFRESH_MS = ID_PROOF_REFRESH_MS

  /**
   * Carry this person's identity in presence, for THIS open: asks `agent`
   * whoami (the host's consent decision) and, when it answers an identity with
   * a proof, sends the proof on the next beat and its hash on every beat after,
   * each beat with a possession proof the agent signs ('prove'). Nothing is
   * sent before whoami answers, nor after it answers null; `null` for the
   * agent stops. Moving to another document clears it. Returns what whoami said.
   */
  async useIdentity(agent: IdentityAgent | null): Promise<PublicIdentity | null> {
    const gen = ++this.idGen
    this.clearIdentity(false)
    if (!agent) { this.pushPresence(); return null }
    let me: PublicIdentity | null = null
    try { me = await agent.whoami() } catch { me = null }
    if (gen !== this.idGen) return me
    const hash = me && typeof me.devicePub === 'string' && me.proof ? await proofHash(me.proof) : null
    if (gen !== this.idGen) return me
    if (me && hash) {
      this.idSelf = { agent, pub: me.devicePub, proof: me.proof!, hash, account: me.accountPub, address: addressOf(me) }
      this.idSendFull = true
    }
    this.pushPresence()
    return me
  }

  /**
   * This copy's own identity, as the others judge it, or null without one. It reads what is held and asks nobody: to the
   * host a whoami answered null is final for the open, so a question asked only to show something could end the identity.
   * What counts is the possession proof the beats carry: for this proof and room, and not older than others accept.
   */
  ownIdentity(): OwnIdentity | null {
    const me = this.idSelf, ik = this.idIk
    if (!me) return null
    const proven = !!ik && ik.hash === me.hash && ik.room === roomIdOf(this.store.doc.collab?.room) && Date.now() - ik.t <= ID_RESEND_WINDOW_MS
    return { pub: me.pub, proof: me.proof, beats: proven ? 'proven' : ik || this.idRetryAt ? 'lapsed' : 'waiting' }
  }

  private clearIdentity(bump = true) {
    if (bump) this.idGen++
    this.idSelf = null
    this.idIk = null
    this.idRetryAt = 0
    this.idSendFull = false
    if (this.idAnswerTimer) { clearTimeout(this.idAnswerTimer); this.idAnswerTimer = null }
  }

  /** The identity fields for one outgoing frame: none when there is no identity or no fresh possession proof. */
  private async identityFields(room: string, hello: boolean): Promise<IdFrameFields> {
    let me = this.idSelf
    if (!me) return {}
    let gen = this.idGen
    let ik = this.idIk
    const now = Date.now()
    if (!ik || ik.room !== room || ik.hash !== me.hash || now - ik.t > SyncSession.ID_REFRESH_MS) {
      if (now < this.idRetryAt) return {}
      let got = await this.signIdKey(me, room)
      if (gen !== this.idGen) return {}
      if (got === 'rekey') {
        // "Confirm it's you": the agent wants a re-authentication ('reauth'), or has
        // had one and now signs with a NEW device key. Ask whoami again (at most once
        // per window) and carry what it answers; the cached key is never just swapped.
        this.idIk = null
        this.idRetryAt = Date.now() + SyncSession.ID_REFRESH_MS
        const next = await this.reidentify(me, gen)
        if (!next) return {}
        me = next
        gen = this.idGen
        got = await this.signIdKey(me, room)
        if (gen !== this.idGen) return {}
        // the new key must sign for itself; anything else waits for the next window
        if (got === 'rekey') got = null
      }
      if (!got) { this.idIk = null; this.idRetryAt = Date.now() + SyncSession.ID_REFRESH_MS; return {} }
      ik = got
      this.idIk = ik
      this.idRetryAt = 0 // it signed: nothing to wait for, in another room either
    }
    const out: IdFrameFields = { idk: me.pub, idh: me.hash, ik: { t: ik.t, g: ik.g } }
    if (hello || this.idSendFull) { out.idp = me.proof; this.idSendFull = false }
    return out
  }

  /**
   * whoami again, after a sign said the device key changed or must. An identity
   * whose key or proof differs becomes this open's identity (its proof goes out on
   * the next beat, and peers verify it as they would any: a beat proves the new key
   * only with a possession proof signed by it). The same key and proof: nothing
   * changes. null, or no proof: consent is withdrawn, as at useIdentity. ANOTHER
   * ACCOUNT is withdrawn too, never switched to: the person consented to use the
   * identity whoami named first (an agent answers whoever is signed in now, and
   * another tab may have signed someone else in).
   */
  private async reidentify(me: NonNullable<SyncSession['idSelf']>, gen: number): Promise<SyncSession['idSelf']> {
    let who: PublicIdentity | null = null
    try { who = await me.agent.whoami() } catch { who = null }
    const hash = who && typeof who.devicePub === 'string' && who.proof ? await proofHash(who.proof) : null
    // ONE check, after both awaits: a withdrawal (or a fresh useIdentity) during the
    // re-asked whoami OR the hash lands here. Nothing changes state between the two
    // awaits, so a second check between them could never decide anything.
    if (gen !== this.idGen || this.idSelf !== me) return null
    // an answer naming no account cannot be the consented one (undefined === undefined must not pass)
    if (!who || !hash || typeof who.accountPub !== 'string' || who.accountPub !== me.account) { this.clearIdentity(); return null }
    if (who.devicePub === me.pub && hash === me.hash) return null
    this.idGen++
    this.idSelf = { agent: me.agent, pub: who.devicePub, proof: who.proof!, hash, account: me.account, address: addressOf(who) }
    this.idIk = null
    this.idSendFull = true
    return this.idSelf
  }

  private lastIdT = 0
  /** The agent's possession proof for `me` in `room`; null (refused, or no answer in
   *  time); or 'rekey' when it refused for re-authentication or signed with another key. */
  private async signIdKey(me: NonNullable<SyncSession['idSelf']>, room: string): Promise<SyncSession['idIk'] | 'rekey'> {
    const t = Math.max(Date.now(), this.lastIdT + 1)
    this.lastIdT = t
    const text = idProveText(await idNonce(room, this.actor, me.pub, me.hash, t), room)
    let timer: ReturnType<typeof setTimeout> | undefined
    const res = await Promise.race([
      Promise.resolve().then(() => me.agent.sign('prove', text)).catch(() => null),
      new Promise<null>((r) => { timer = setTimeout(() => r(null), SyncSession.ID_SIGN_TIMEOUT_MS) }),
    ]).finally(() => clearTimeout(timer))
    if (res && res.ok === false && res.reason === 'reauth') return 'rekey'
    if (res && res.ok === true && typeof res.pub === 'string' && res.pub !== me.pub) return 'rekey'
    // the key that signed must be the one the proof certifies
    if (!res || res.ok !== true || res.pub !== me.pub || typeof res.sig !== 'string') return null
    return { t, g: res.sig, room, hash: me.hash }
  }

  /** A peer asked for our proof: one answer per cooldown, carrying it on a beat. */
  private answerIdq(f: IdqFrame) {
    const me = this.idSelf
    if (!me || f.to !== this.actor || f.h !== me.hash) return
    if (this.idAnswerTimer) return // an answer is already due
    const wait = this.idLastAnswer + SyncSession.ID_ANSWER_COOLDOWN_MS - Date.now()
    const answer = () => {
      this.idAnswerTimer = null
      if (this.idSelf !== me) return
      this.idLastAnswer = Date.now()
      this.idSendFull = true
      this.pushPresence()
    }
    if (wait <= 0) answer()
    else this.idAnswerTimer = setTimeout(answer, wait)
  }

  /**
   * The bento/id identity `actor` has PROVEN in this session (A4): its latest
   * beat proved possession of the key it names, for this room, this actor and
   * this proof, and the proof whose own hash it named is held. Null otherwise,
   * and always null for an actor that is not present. A proof is public, so
   * anyone can copy one: only this answer may be resolved.
   */
  peerIdentity(actor: string): { pub: string; proof: IdentityProof } | null {
    return this.peersMap.has(actor) ? this.ids.peer(actor) : null
  }

  /** Has `actor` proven, in this session, that it holds the identity key `pub`? */
  identityProven(actor: string, pub: string): boolean {
    return this.peersMap.has(actor) && this.ids.proven(actor, pub)
  }

  /**
   * Ask `agent` who `actor` is: 'unproven', without asking, unless
   * peerIdentity has an answer; otherwise the agent's answer to
   * resolve({pub, proof}), null on any failure. Never throws.
   */
  async resolvePeer(actor: string, agent: IdentityAgent): Promise<ResolvedIdentity | null | 'unproven'> {
    const id = this.peerIdentity(actor)
    if (!id) return 'unproven'
    try { return (await agent.resolve({ pub: id.pub, proof: id.proof })) ?? null } catch { return null }
  }

  /** An incoming beat: judged for its key proof, then recorded, in arrival order. */
  private notePresence(actor: string, p: PresenceInfo, kp: unknown, f: IdFrameFields) {
    if (!p || typeof p !== 'object') return
    const gen = this.proofGen
    const room = roomIdOf(this.store.doc.collab?.room)
    void this.proofs.accept(actor, room, p.pub, kp, () => {
      if (gen === this.proofGen) this.touchPeer(actor, p)
    })
    const { idk, idh, ik, idp } = f
    void this.ids.accept(actor, room, { idk, idh, ik, idp }, (changed, ask) => {
      if (gen !== this.proofGen) return
      if (ask) this.send({ t: 'idq', a: this.actor, to: actor, h: ask })
      if (changed) this.emitPeers()
    })
  }

  /**
   * Has `actor` proven, in this session, that it holds the key `pub`? True only
   * while that actor is present, its latest beat named `pub` with a valid, fresh
   * key proof, and no revocation of `pub` has been seen in that room. The presence `pub` and
   * `role` fields alone never make this true.
   */
  keyProven(actor: string, pub: string): boolean {
    return this.peersMap.has(actor) && this.proofs.proven(actor, pub)
  }

  /** A revocation of `pub` was seen in `room` (the relay's note, or this copy's own). */
  noteRevoked(pub: string, room = roomIdOf(this.store.doc.collab?.room)) {
    this.proofs.revoke(pub, room)
    this.emitPeers()
  }

  private touchPeer(actor: string, p: PresenceInfo) {
    // a key proof belongs on the frame, never in the peer record an app reads
    const { kp: _kp, idk: _k, idh: _h, ik: _i, idp: _p, ...rest } = p as PresenceInfo & { kp?: unknown; idk?: unknown; idh?: unknown; ik?: unknown; idp?: unknown }
    // the views read these as they are: one wrong-typed field must not make them throw
    const { name, color, slide, sel, editing, pub, role, unnamed } = rest
    const str = <T>(x: T) => (typeof x === 'string' ? x : undefined)
    this.peersMap.set(actor, { ...rest, name: str(name) ?? '', color: str(color) ?? '', slide: str(slide) ?? '',
      sel: Array.isArray(sel) ? sel : [], editing: str(editing), pub: str(pub), role: str(role), unnamed: unnamed === true ? true : undefined, actor, at: Date.now() })
    this.emitPeers()
  }

  private sweepPeers() {
    const cut = Date.now() - PEER_TTL_MS
    let changed = false
    for (const [a, p] of this.peersMap) {
      if (p.at < cut) {
        this.peersMap.delete(a)
        this.proofs.drop(a)
        void this.ids.drop(a)
        changed = true
      }
    }
    if (changed) this.emitPeers()
  }

  peers(): Peer[] {
    return [...this.peersMap.values()].sort((a, b) => (a.actor < b.actor ? -1 : 1))
  }

  onPeers(fn: () => void): () => void {
    this.peerListeners.add(fn)
    return () => this.peerListeners.delete(fn)
  }

  private emitPeers() {
    this.unseen?.peers(this.peersMap.values(), this.clock(), Date.now())
    this.peerListeners.forEach((fn) => this.quietly(fn))
  }

  // --- relay refusals -------------------------------------------------------

  // ——— broadcast: the presenter's show, and the audience's reception ———
  private showCfg: ShowConfig | null = null
  private showListeners = new Set<(e: ShowEvent) => void>()

  /** The presenter's live-verb surface, or null when no show is running. */
  show: ShowVerbs | null = null

  /** Subscribe to show events (verbs, count, checkpoint, close). */
  onShow(fn: (e: ShowEvent) => void): () => void {
    this.showListeners.add(fn)
    return () => this.showListeners.delete(fn)
  }
  private emitShow(e: ShowEvent) { this.showListeners.forEach((fn) => this.quietly(() => fn(e))) }

  /** The online transport, if one is connected — the only one with a show. */
  private showTransport(): Transport | undefined {
    return this.transports.find((t) => typeof t.setShowKey === 'function')
  }

  /** the projected document as the audience was last sent it */
  private showSent: SyncDoc | null = null
  /** the room's edits of this show as `ops` sent them, for as long as the relay would
   *  have kept them: each snapshot makes it drop what it has */
  private showOps: Op[] = []
  private showOpsSize = 0
  /** the connection is away: the audience gets nothing until it has the deck again */
  private showAway = false

  /** Send the audience the whole projected document. The state is built ONLY from it, a
   *  plain adopt: no stash and no text history to leak past the projection. */
  private sendShowSnap(tr: Transport | undefined, cfg: ShowConfig) {
    const { doc } = cfg.snapshot(), engine = new this.host.engine(this.actor), was = this.showSent
    engine.adopt(doc as never)
    this.showSent = doc
    this.showAway = false
    const state = JSON.parse(JSON.stringify(engine.toJSON())) as SyncStateJSON
    const sent = tr?.sendAudSnap?.(this.showFit(doc, state, was ?? undefined), state)
    // a snapshot does not say which pictures are gone: some may only have been left out
    const gone = Object.keys(was?.assets ?? {}).filter((k) => !(k in (doc.assets ?? {})))
      .map((k, i) => ({ a: 'view', s: i + 1, l: 0, op: 'set', k: `assets.${k}` }) as unknown as Op)
    if (this.showOps.length || gone.length) void tr?.sendAud?.(this.showOps.slice(), gone)
    return sent
  }

  private keepShowOps(ops: Op[]) {
    this.showOps.push(...ops)
    this.showOpsSize += ops.length ? byteLength(ops) : 0
    // past what the relay keeps: an audience copy up to 1.3.2 that joins later has a gap
    // from here on, as it always had after the relay asked for a snapshot
    if (this.showOpsSize > SHOW_EDIT_MAX) this.showOps = []
  }

  /** `doc` without the pictures that no longer fit in one frame, which the relay would
   *  refuse whole: first those the audience was sent before (its handout has most of
   *  them), the largest first. */
  private showFit(doc: SyncDoc, state: SyncStateJSON, was?: SyncDoc): SyncDoc {
    if (!tooLargeForFrame(JSON.stringify({ doc, state }))) return doc
    const assets = { ...doc.assets }, had = (k: string) => (was?.assets?.[k] === assets[k] ? 1 : 0)
    for (const k of Object.keys(assets).sort((a, b) => had(b) - had(a) || String(assets[b]).length - String(assets[a]).length)) {
      delete assets[k]
      if (!tooLargeForFrame(JSON.stringify({ doc: { ...doc, assets }, state }))) break
    }
    return { ...doc, assets }
  }

  /**
   * Begin broadcasting. The caller is already sharing (a proven writer); this
   * installs the show key, waits until the socket may write, sends the first
   * audsnap, and opens the verb surface. Ops flow to the audience from that
   * audsnap on; nothing does before it.
   *
   * Rejects with a ShowStartError when no connection is ready in time, and at once
   * when endShow, a second start, or the end of this transport cancels it. Then
   * nothing of it is sent any more, and a show the relay was already told of ends
   * (by `end`, or by the relay's grace period when the connection is gone).
   */
  async startShow(cfg: ShowConfig): Promise<void> {
    const tr = this.showTransport()
    if (!tr?.setShowKey) throw new Error('startShow: no online transport to broadcast on')
    if (tr.audience) throw new Error('startShow: an audience copy cannot present')
    this.dropShow()
    let cancel = () => {}
    const cancelled = new Promise<never>((_, no) => { cancel = () => no(new ShowStartError('cancelled')) })
    cancelled.catch(() => {})
    this.cancelStart = cancel
    // false = it did not happen. Asked again after each step: a cancel and the
    // step's own answer can arrive together.
    const step = async (p: unknown) => {
      if (await Promise.race([p, cancelled]) === false) throw new ShowStartError('no-connection')
    }
    const still = () => { if (this.cancelStart !== cancel) throw new ShowStartError('cancelled') }
    let timer: ReturnType<typeof setTimeout> | undefined, drops = 0
    try {
      await step(tr.setShowKey(cfg.showKey)); still()
      await step(Promise.race([
        tr.showReady ? tr.showReady() : tr.writeReady?.(),
        new Promise<boolean>((r) => { timer = setTimeout(() => r(false), this.showReadyWaitMs) }),
      ])); still()
      drops = this.showDrops
      await step(tr.sendVerb?.('live')); still()
      this.showCfg = cfg // from here on an edit is newer than the snapshot
      await step(this.sendShowSnap(tr, cfg)); still()
    } catch (err) {
      if (this.cancelStart === cancel) await this.endShow()
      else await this.showEnding // the caller may close the connection next
      throw err
    } finally { clearTimeout(timer) }
    this.showNow = {}
    const say = (kind: 'nav' | 'black' | 'laser') => (p: unknown) => {
      if (kind !== 'laser') this.showNow[kind] = p
      if (!this.showAway) void this.showTransport()?.sendVerb?.(kind, p)
    }
    this.show = { nav: say('nav'), black: say('black'), laser: say('laser') }
    if (drops !== this.showDrops) this.showLost() // while the last frame left
  }

  /** where the presenter is and whether the screen is black: said again on coming back */
  private showNow: { nav?: unknown; black?: unknown } = {}
  /** counts connections lost */
  private showDrops = 0
  private showReturning: ShowVerbs | null = null
  showAwayMaxMs = SHOW_AWAY_MAX_MS

  /** The transport's connection is gone. A show that is on goes on when it is back:
   *  the relay ends one whose presenter does not say `live` again. */
  showLost(heard = Date.now()) {
    this.showDrops++
    const tr = this.showTransport(), mine = this.show
    if (!tr?.showReady || !mine || !this.showCfg || this.showReturning === mine) return
    this.showReturning = mine
    this.showAway = true
    this.emitShow({ t: 'link', on: false, away: 0 })
    void this.showAgain(tr, this.showCfg, mine, heard).finally(() => { if (this.showReturning === mine) this.showReturning = null })
  }

  /** `since` is when the relay was last heard, not when that was noticed: a computer
   *  that slept notices on waking. */
  private async showAgain(tr: Transport, cfg: ShowConfig, mine: ShowVerbs, since: number) {
    const ended = () => this.show !== mine
    for (;;) {
      const back = await tr.showReady!()
      if (ended()) return
      if (!back || Date.now() - since > this.showAwayMaxMs) {
        this.dropShow()
        this.emitShow({ t: 'over' })
        return
      }
      const drops = this.showDrops
      const live = await tr.sendVerb?.('live')
      if (ended()) return
      const { nav, black } = this.showNow
      if (live !== false && await this.sendShowSnap(tr, cfg) !== false && !ended() && drops === this.showDrops) {
        if (this.showNow.nav === nav && nav !== undefined) void tr.sendVerb?.('nav', nav)
        if (this.showNow.black === black && black !== undefined) void tr.sendVerb?.('black', black)
        this.emitShow({ t: 'link', on: true, away: Date.now() - since })
        return
      }
      if (ended()) return
      this.showAway = true
      await new Promise((r) => setTimeout(r, 500)) // lost again, or could not sign: not at once
      if (ended()) return
    }
  }
  showReadyWaitMs = SHOW_READY_WAIT_MS
  /** the latest start's own cancel; also what tells it that it is still the latest */
  private cancelStart: (() => void) | null = null
  private showEnding: Promise<unknown> | undefined

  /** No show, and none starting: nothing more goes to the audience. */
  private dropShow() {
    this.show = null
    this.showCfg = null
    this.showSent = null
    this.showOps = []
    this.showOpsSize = 0
    const cancel = this.cancelStart
    this.cancelStart = null
    cancel?.()
    void this.showTransport()?.setShowKey?.(null)
  }

  /** End the show, or cancel its start: a signed `end` goes out (the transport
   *  leaves it out when no `live` did), and the key is dropped. What a show that
   *  was on has just sent still goes first (the laser lifted, a last edit); of a
   *  start, nothing more does. */
  async endShow(): Promise<void> {
    const tr = this.showTransport(), on = !!this.show
    if (on) { this.show = this.showCfg = this.showSent = this.cancelStart = null; this.showOps = []; this.showOpsSize = 0 }
    else this.dropShow()
    this.showEnding = Promise.resolve(tr?.sendVerb?.('end'))
    await this.showEnding
    if (on && !this.cancelStart) await tr?.setShowKey?.(null) // else a newer start's
  }

  /**
   * After any change to the document during a show, tell the audience, twice in one
   * frame:
   *   view  what changed in ITS view of the document (SyncEngine.editsFor).
   *   ops   the room's own ops, projected. All that slides up to 1.3.2 reads, and all it
   *         may ever be sent: an old audience copy hands on what it gets to an editor in
   *         the same browser, where anything but a real edit does harm.
   * The room's ops do not serve an audience well. They are numbered per person, and it
   * has not had the earlier ones, nor those the projection hides, so it waits for them
   * forever; and a text edit names letters by a history the snapshot leaves out.
   *
   * An edit the audience may not see sends no frame. `all`: more may have changed than
   * `ops` say.
   */
  private projectToAudience(ops: Op[] = [], all = !ops.length) {
    const cfg = this.showCfg, was = this.showSent
    if (!cfg || !was) return
    // what a writer had before them is for writers: an audience has no value of its own to look for
    const old = ops.map((op) => (op.op === 'set' && op.pr ? { ...op, pr: undefined, nm: undefined } : op)).flatMap((op) => cfg.projectOp(op) ?? [])
    this.keepShowOps(old)
    if (this.showAway) return
    // the differ leaves such a picture to the room's blob store, which the audience has
    // no key to: only a snapshot has room for it
    const big = Object.entries(this.store.doc.assets ?? {}).some(([k, v]) => typeof v === 'string' && v.length > BLOB_INLINE_MAX && v !== was.assets?.[k])
    if (!big && !all && !old.length) return
    let view: Op[] | null = null
    if (!big) try {
      const { doc } = cfg.snapshot()
      view = this.state.editsFor(was as never, doc as never, 'view')
      // the relay keeps 256 KB, sealed, for those who join later: both count
      if (byteLength([view, old]) > SHOW_EDIT_MAX) view = null
      else this.showSent = doc
    } catch (err) { console.error('[bento-sync] show edit failed, sending the whole deck', err) }
    if (old.length || view?.length) void this.showTransport()?.sendAud?.(old, view ?? [])
    if (!view) this.showSnapshot()
  }

  /** The relay asked us to checkpoint (soft cap) or refused an aud op
   *  (show-full). Either way a fresh audsnap re-bases the audience and resets
   *  the relay's cap; the audsnap subsumes any refused batch, so nothing needs
   *  resending. The session does this itself (it holds snapshot()); the event
   *  is for the app's awareness. */
  showCheckpoint(): void {
    this.showOps = []
    this.showOpsSize = 0
    this.showSnapshot()
  }

  private showSnapshot(): void {
    if (!this.showCfg || !this.showSent || this.showAway) return
    void this.sendShowSnap(this.showTransport(), this.showCfg)
    this.emitShow({ t: 'checkpoint' })
  }
  showCount(n: number): void { this.emitShow({ t: 'count', n }) }
  showVerb(kind: 'nav' | 'black' | 'laser', payload: unknown): void { this.emitShow({ t: 'verb', kind, payload }) }
  showClosed(code: number): void { this.emitShow({ t: 'closed', code }) }
  /** An aud op batch arrived (audience): apply through the reader path. They come in
   *  order, and nobody could send a missing one, so each takes the next number here: the
   *  room's ops, all that slides up to 1.3.2 sends, have gaps. A `view` batch gets its
   *  place in the order here too: a second presenter knows nothing of the first one's.
   *  One batch without a `view` means a presenter who sends none: `ops` it is, until the
   *  next snapshot. They are never mixed. */
  applyShowOps(ops: Op[], view?: Op[]): void {
    if (!view) this.showByOps = true
    const at: Record<string, number> = Object.create(null), mark = (++this.showSeen).toString(36).padStart(9, '0')
    this.applyRemote(this.showByOps
      ? ops.filter(isOp).map((op) => ({ ...op, s: at[op.a] = (at[op.a] ?? this.state.vv[op.a] ?? 0) + 1 }))
      : view!.filter(isOp).map((op, i) => ({ ...op, a: mark, s: i + 1 })))
  }
  private showByOps = false
  private showSeen = 0
  /** An aud snapshot arrived (audience). It is the deck, whatever this copy held: the
   *  audience has no edits of its own, and a slide deleted since is not in it. */
  applyShowSnap(doc: SyncDoc, state: SyncStateJSON): void {
    if (!state || state.v !== SYNC_V) return
    const engine = new this.host.engine(this.actor), view = this.host.captureView?.()
    this.applying = true
    try {
      if (!engine.takeSnapshot(this.store.doc as never, doc as never, state).changed) return
      this.state = engine
      this.showByOps = false
      this.afterRemoteChange(true, view)
    } finally { this.applying = false }
  }

  /** the editor subscribes here to toast what the relay refused */
  onNotice(fn: (n: SyncNotice) => void): () => void {
    this.noticeListeners.add(fn)
    return () => this.noticeListeners.delete(fn)
  }

  private emitNotice(n: SyncNotice) {
    this.noticeListeners.forEach((fn) => fn(n))
  }

  /** when each kind of kept-edit refusal was last told (see refused) */
  private lastKeptNotice = new Map<string, number>()

  /**
   * A transport reports that the relay refused a frame. Only 'too-large' is
   * permanent: the named ops can never be delivered, so they leave the resend
   * log. 'room-full' and 'storage-failed' are not the edit's fault: those ops
   * stay in the log, and the next reconnect sends them again.
   *
   * Why dropping a too-large edit is the right call, and why it is narrow: `missingFor` answers
   * every peer `need` (and `onRelayReady`) out of `log`, so an op the relay
   * will always refuse would be re-offered, re-sent, re-refused — forever.
   * That loop is the bug this exists to break. The price is real and cannot be
   * undone: the local document KEEPS the change, remote replicas never see it,
   * and nothing reconciles it later (short of the file being re-opened, which
   * re-adopts the doc wholesale). Because it is a permanent divergence we drop
   * ONLY the exact ops the refused frame carried — never a range, never the
   * rest of the log, and never anything when the frame couldn't be identified.
   *
   * Dropped, but not left as a HOLE. Peers apply an actor's ops in unbroken order
   * and hold back everything past a missing one, so a hole here also stopped
   * every LATER edit from this copy, with nothing said about those. A stand-in
   * with the same number goes in its place: a delete of a node nobody has, which
   * every shipped client takes and which changes nothing. What peers lack is kept
   * in `lost`, and goes once it fits: at once when it was made smaller, or
   * deleted, before the refusal came, and then there is nothing to tell.
   */
  refused(code: RefusalCode, ops: Op[] | null, opts?: { snapshot?: boolean }) {
    const doomed = ops ?? []
    // Only size is the edit's own fault. A full room or failed storage is not: the
    // edits stay in the log, and the next reconnect sends them.
    if (doomed.length && code === 'too-large') {
      const keys = new Set(doomed.map((o) => `${o.a}:${o.s}`))
      const standIns: Op[] = []
      this.log = this.log.flatMap((o) => {
        if (!keys.has(`${o.a}:${o.s}`)) return [o]
        if (isStandIn(o)) return [] // refused as well: nothing smaller to send, so never again
        const s: Op = { a: o.a, s: o.s, l: o.l, op: 'del', kind: 'element', id: STAND_IN }
        standIns.push(s)
        const lost = o.a === this.actor ? this.state.lostBy(o) : undefined
        if (lost) this.lost.set(...lost)
        return [s]
      })
      this.logChanges++
      if (standIns.length) this.send({ t: 'ops', a: this.actor, ops: standIns })
      if (doomed.every(isStandIn)) return // its edit was already told
      this.flush() // made smaller before it was refused: it goes now
      if (doomed.every((o) => isStandIn(o) || this.madeGood(o))) return
    }
    // A kept edit is sent again at the next reconnect, and every refusal of it
    // would say the same thing again: one notice a minute for each code.
    // Typing beside something too large makes a new edit too large each time: once
    // a minute for each place, too.
    const about = code !== 'too-large' ? code : doomed.length ? JSON.stringify(doomed.map((o) => ('id' in o ? [o.id] : [o.el, 'sl' in o && o.sl, 'k' in o && o.k]))) : null
    if (about) {
      const now = Date.now(), last = this.lastKeptNotice.get(about)
      if (last !== undefined && Math.abs(now - last) < KEPT_NOTICE_MS) return
      if (this.lastKeptNotice.size > 100) this.lastKeptNotice.clear()
      this.lastKeptNotice.set(about, now)
    }
    this.emitNotice({
      code,
      // only a change too large on its own is gone for good; the others stay in the log
      permanent: code === 'too-large',
      ops: doomed.length,
      ...(this.host.carriesMedia(doomed) ? { media: true } : {}),
      ...(opts?.snapshot ? { snapshot: true } : {}),
    })
  }

  /** Is what this refused op of ours carried out of date, or sent another way since? */
  private madeGood(o: Op): boolean {
    if (o.a !== this.actor) return false
    const lost = this.state.lostBy(o)
    if (lost) return !this.lost.has(lost[0])
    if (o.op !== 'set') return false
    const r = this.state.regs[`${o.el ?? o.sl ?? DOC_NODE} ${o.k}`]
    return !!r && (r[0] !== o.l || r[1] !== o.a)
  }

  // --- snapshots (online catch-up + file-fork merge) ------------------------

  /**
   * A doc clone SAFE to put in a relay snapshot frame. Inline assets larger than
   * BLOB_INLINE_MAX are DROPPED — exactly as crdt.ts diffDoc keeps them out of
   * ops — because they travel as blobs (offloadAssets) and the receiver
   * materialises them with resolveBlobs. Without this, a photo-heavy deck's
   * snapshot inlines the whole asset table and the frame text (after JSON +
   * AES-GCM + base64) exceeds the relay's MAX_FRAME, so the relay refuses it
   * 'too-large'; since a snapshot is never acked no op matches the refusal and
   * the editor showed the wrong per-change limit. `blobs` is left intact so the
   * references survive. See docs/DECISIONS.md and docs/blob-offload.md.
   */
  private snapshotDoc(): SyncDoc {
    const doc = JSON.parse(JSON.stringify(this.store.doc)) as SyncDoc
    // A snapshot is readable by EVERY room-key holder, readers included, but the
    // live doc carries this device's whole collab block (owner / writer private
    // keys, invite material). So every never-synced field leaves the snapshot:
    // the engine's skipDoc set, unconditionally and map-independently, apart
    // from the structural container. Receivers lose nothing — mergeSnapshot only
    // copies keys that have a register, and skipDoc keys never get one.
    const skip = this.state.S.skipDoc
    const rec = doc as unknown as Record<string, unknown>
    for (const k of Object.keys(rec)) if (skip.has(k) && k !== this.state.S.parents) delete rec[k]
    const assets = doc.assets
    if (assets)
      for (const [k, v] of Object.entries(assets))
        if (typeof v === 'string' && v.length > BLOB_INLINE_MAX) delete assets[k]
    return doc
  }

  /** The sync state as a snapshot may carry it: the doc-level registers of every
   *  key snapshotDoc() strips are dropped too — a register whose value is missing
   *  from the snapshot doc would read to a receiver's mergeSnapshot as a DELETE. */
  private snapshotState(): SyncStateJSON {
    const j = JSON.parse(JSON.stringify(this.state.toJSON())) as SyncStateJSON
    const skip = this.state.S.skipDoc
    const regs: SyncStateJSON['regs'] = {}
    for (const [rk, r] of Object.entries(j.regs ?? {})) {
      if (rk.startsWith(`${DOC_NODE} `) && skip.has(rk.slice(DOC_NODE.length + 1))) continue
      regs[rk] = r
    }
    j.regs = regs
    return j
  }

  /** THE snapshot builder. Every path that sends a snapshot off this peer — the
   *  relay upload (snapshot()), the hello re-snap, the fork broadcast, and the
   *  flush-time fork snap — builds from this and from nothing else. */
  private snapshotPair(): { doc: SyncDoc; state: SyncStateJSON } {
    const pair = { doc: this.snapshotDoc(), state: this.snapshotState() }
    this.missing.set(pair.state, this.state.lack())
    return pair
  }
  /** what this copy did not have at all when it made a state */
  private missing = new WeakMap<SyncStateJSON, Lack | undefined>()

  /** The edits that wait here for their place: no snapshot has them (SyncEngine.waiting). */
  unplaced(): Op[] { return this.state.waiting() }

  /** current (doc, sync-state) pair for an encrypted relay snapshot */
  snapshot(): { doc: SyncDoc; state: SyncStateJSON } {
    this.flush()
    return this.snapshotPair()
  }

  /** How many inline assets are still awaiting blob offload — over
   *  BLOB_INLINE_MAX and without a published `blobs` reference yet. While this is
   *  > 0 a joining collaborator may see those pictures blank until the reference
   *  syncs, so the editor can surface "N pictures still uploading". Cheap: one
   *  pass over the asset table. */
  pendingBlobUploads(): number {
    const doc = this.store.doc
    const assets = doc.assets ?? {}
    let n = 0
    for (const [k, v] of Object.entries(assets))
      if (typeof v === 'string' && v.length > BLOB_INLINE_MAX && !doc.blobs?.[k]) n++
    return n
  }

  /** merge a remote snapshot (relay replay for far-behind joiners) */
  applySnapshot(rdoc: SyncDoc, rstate: SyncStateJSON, fromRoom = false, q = 0) {
    if (!rstate || rstate.v !== SYNC_V) return // pre-v2 room snapshot — unusable
    if (fromRoom) { this.roomQ = -1; this.roomHolds(rstate.vv ?? {}, rstate.lack, q) } // the relay's own word, over anybody's
    this.flush()
    this.applying = true
    const view = this.host.captureView?.()
    try {
      const had = JSON.stringify(this.have)
      this.ownLetters?.before([...this.state.comings(rstate), ...this.state.comings(this.state.waiting())])
      this.mayGo([])
      const res = this.state.mergeSnapshot(this.store.doc, rdoc, rstate)
      this.went()
      if (res.changed) {
        this.putBack()
        this.afterRemoteChange(true, view)
        // We absorbed register-only state a snapshot carried — it isn't in our
        // log, so a peer that joins later can't learn it from our catch-up. Carry
        // it onward: re-snap new peers too (bounded once-per-peer, see 'hello').
        // This is what converges a 3-tab offline chain (A forks, B merges A, C
        // joins asking B) over replay-less BroadcastChannel.
        this.carriesForkState = true
        this.projectToAudience()
        // what we have now: nobody needs to send it again
        if (!fromRoom && JSON.stringify(this.have) !== had) this.sayWhatWeHave()
      }
      if (!fromRoom) this.storeSoon()
    } finally {
      this.applying = false
    }
  }

  /** re-announce (an online transport reconnected) */
  hello() {
    this.sendPresence({ t: 'hello', a: this.actor, ...this.have, p: this.presence() })
    if (this.forkPending) {
      // rejoining offline fork: our contributions live in doc values +
      // restored registers, not ops — a state snapshot is how they travel
      const s = this.snapshot()
      this.broadcast({ t: 'snap', a: this.actor, doc: s.doc, state: s.state })
    }
  }

  /**
   * Relay replay finished. `seen` holds the (actor,seq) pairs the room
   * already has; anything in our log it lacks gets (re)sent for persistence
   * — covers ops minted before the transport connected. Returns whether a
   * fresh server snapshot should be uploaded: 'store' when the room lacks edits
   * that only a snapshot can bring it. They stay owed until it is there
   * (roomStored), over any number of connections, and a file opened later finds
   * out for itself, by comparing with what the room holds then.
   */
  onRelayReady(seen: Set<string>, q = Infinity): boolean | 'store' {
    // a lower number than one that was given: the room was emptied, or it is another relay
    if (q < this.roomQ) { this.roomVV = {}; this.roomLack = undefined; this.roomQ = -1; this.roomIsOurs = false }
    const missing = this.log.filter((o) => !seen.has(`${o.a}:${o.s}`))
    if (missing.length) this.send({ t: 'ops', a: this.actor, ops: missing })
    // what this copy has now that it caught up: whoever has more sends it
    this.send({ t: 'need', a: this.actor, ...this.have })
    if (this.roomLacks && this.forkPending) { this.send({ t: 'ops', a: this.actor, ops: [] }); return 'store' }
    this.lookForPictures(true)
    if (!this.roomLacks) this.forkPending = false
    this.storeSoon()
    return false
  }

  /**
   * Stamp the CRDT state into doc.collab.sync so the SAVED file can rejoin
   * as a true fork later. Called by the save/serialize paths. A file whose
   * sharing was stopped gets no state, but one it has is brought up to date: left as
   * it was, it goes on holding what was deleted since. One that was never shared
   * is stamped where the app says so (SyncHost.stateBeforeSharing).
   */
  stampInto(doc: SyncDoc) {
    if (!doc.collab) return
    // an audience copy has no edits to bring back, and what it was sent is for no room
    if (doc.collab.role === 'audience') { delete doc.collab.sync; return }
    if (doc.collab.on === false && !doc.collab.sync && !(doc.collab.shared === false && this.host.stateBeforeSharing)) return
    this.flush()
    const waits = doc === this.store.doc && !this.store.readOnly ? this.ownLetters?.hurry() ?? [] : []
    if (waits.length) this.putIn(waits)
    doc.collab.sync = copy(this.state.toJSON())
    // for this person's own file only: copies for others take over what they know of `collab`, and this is not in it
    const marks = this.own?.save() ?? [], letters = this.ownLetters?.save(this.wroteHere) ?? {}, some = Object.keys(letters).length > 0
    const by = marks.length || some ? thisBrowser(doc.docId, true) : undefined
    if (marks.length || some) doc.collab.own = { ...(by && { by }), ...(marks.length && { marks }), ...(some && { letters }) }; else delete doc.collab.own
    if (this.unseen) putAway(doc, this.unseen.keep(this.clock(), Date.now()))
  }

  // --- plumbing -------------------------------------------------------------

  private send(frame: Frame) {
    const stamped = { ...frame, pv: SYNC_V }
    for (const tr of this.transports) tr.send(stamped)
  }

  private broadcast(frame: Frame) {
    this.send(frame)
  }
}

