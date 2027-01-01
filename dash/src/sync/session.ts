// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento-sync session for dash — the bridge between the CRDT engine (crdt.ts)
// and the running workbook. Owns: the patch tap on the store, transports
// (same-machine BroadcastChannel always; an online relay can be added),
// presence, and peer catch-up. Design: docs/dash-collab.md.
//
// Wire protocol (one JSON frame per message; E2EE happens inside the online
// transport — this layer never knows), IDENTICAL to slides':
//   {t:'hello', a, vv, p}    join/announce — receivers reply hello + missing ops
//   {t:'ops',   a, ops}      op batch
//   {t:'need',  a, vv, lack} gap catch-up request; `lack`: sheets shown again that it has not got
//   {t:'p',     a, p}        presence heartbeat   {t:'bye', a}  leave
//   {t:'snap',  a, doc, state}  state-based fork merge
//
// WHERE THIS DIFFERS FROM SLIDES, and why. Slides diffs two whole-document
// snapshots on every commit. A dash workbook is 10-25 MB, `JSON.stringify` on
// it costs ~10 ms, and the shadow copy doubles resident memory — so there is
// no shadow here. Ops are minted from the store's own `Patch` objects, which
// already describe every mutation exactly, and they are minted BEFORE the
// store applies them (crdt.ts `local()` explains why it has to be that way).

import { linesMoved } from '../edition.ts'
import type { Store, Patch } from '../store.ts'
import type { CanvasSheet, DashDoc, Sheet } from '../model.ts'
import { withUsedWords } from '../words.ts'
import { DashSync, SYNC_V, DOC_NODE, LOCAL_ONLY_DOC_KEYS, committableList, heard, isBook, sheetOf, takesBack, validOp, type Op, type SyncStateJSON } from './crdt.ts'
import { Clashes, text, type Clash } from './clash.ts'
import { collabOf, copyCanWrite, importSignKey, mintCollab, switchOff, type CollabBlock } from './online.ts'
import { offlineEnabled } from '../../../kernel/src/net.ts'
import { cameFrom, hasOldKeys, hearReset, keepKeys, keptKeys, neverSharedYet, noteFrom, openKeys, ownCopy, wasReset, withKeys, type NextKeys, type SealedKeys } from './keys.ts'
import { contentHash, readState, sameContent, sheetHash, type SavedSync } from './origin.ts'
import { foldRows } from './runs.ts'
import { mintDiff } from './restore.ts'
import { shiftReader } from '../addresses.ts'
import { stampFits } from '../sheetfilter.ts'
import { lsJson, lsSetJson } from '../../../kernel/src/storage.ts'
import { typedName } from '../../../kernel/src/author.ts'
import { KeyProofs, roomIdOf, signProof, type KeyProof } from '../../../kernel/src/sync/keyproof.ts'
import { presenceName, actorColor, cleanPresence, isActor, sameSel, throttle, type PresenceSel } from './presence.ts'

export interface PresenceInfo {
  name: string
  color: string
  /** the sheet this person is looking at */
  sheet: string
  /** v2 fine-grained: the key this copy signs with, as received: ask
   *  SyncSession.keyProven(actor, pub) before treating it as this peer's key. */
  pub?: string
  /** capability of this copy, derived locally from its collab material */
  role?: 'owner' | 'editor' | 'viewer'
  /** `name` is this person's address, for want of a typed name (kernel PresenceInfo): shown, never offered where a person is picked */
  unnamed?: true
  /** OPTIONAL, additive: where on `sheet` this person's cursor and range are
   *  (presence.ts). Older peers send none and ignore one. View state — it never
   *  enters the document or the CRDT. */
  sel?: PresenceSel
}

export interface Peer extends PresenceInfo {
  actor: string
  at: number
}

interface HelloFrame { t: 'hello'; a: string; vv: Record<string, number>; p: PresenceInfo; kp?: KeyProof }
/** `alone`: between windows of one computer, from one that is in no room: a live one beside it passes that on */
interface OpsFrame { t: 'ops'; a: string; ops: Op[]; alone?: true }
interface NeedFrame { t: 'need'; a: string; vv: Record<string, number>; lack?: string[]; has?: Record<string, string> }
/** `kp`: the sender holds the key that `p.pub` names (kernel keyproof.ts). Older versions ignore it */
interface PresFrame { t: 'p'; a: string; p: PresenceInfo; kp?: KeyProof }
interface ByeFrame { t: 'bye'; a: string }
interface SnapFrame { t: 'snap'; a: string; doc: DashDoc; state: SyncStateJSON }

/** Between windows of ONE COMPUTER only (see `onLocalFrame`): sharing was turned
 *  on in one of them, at `at`. Off the relay it means nothing and is ignored. `keys`: those of `room`, sealed under the
 *  ones that the workbook had before its first share (never a key as it is). `late`: told to a window that has just been
 *  opened. `reset`: access to `room` was reset. */
interface ShareFrame { t: 'share'; a: string; room: string; at?: number; keys?: SealedKeys; late?: true; reset?: true }
/** Two windows that share a workbook for the first time within this long each made keys (as in the kernel's session.ts) */
const AT_ONCE_MS = 5000

/** Every frame is stamped with the sync protocol version (`pv`); frames
 *  without the current one are dropped, because their keys do not interoperate. */
/** What is missing in lines that are back, and what somebody has of it: register, edit (and value) */
interface WantFrame { t: 'want' | 'give'; a: string; list: unknown[] }
export type Frame = (WantFrame | HelloFrame | OpsFrame | NeedFrame | PresFrame | ByeFrame | SnapFrame | ShareFrame) & { pv?: number }

export interface Transport {
  readonly kind: string
  /** a connection was made at some time (the relay's) */
  readonly begun?: boolean
  /** `must`: a snapshot peers cannot do without, however large. 'fits': the room keeps it only when it does not fit one frame */
  send(frame: Frame, must?: boolean | 'fits'): void
  close(): void
}

/** Why the relay refused a frame. Everything but 'rate-limited' is PERMANENT
 *  for the frame that drew it: retrying can only reproduce the refusal. */
export type RefusalCode = 'too-large' | 'storage-failed' | 'room-full' | 'rate-limited'

export interface SyncNotice {
  code: RefusalCode | 'patch-refused' | 'left-out' | 'not-back' | 'file-full' | 'older-dash' | 'older-room' | 'newer-dash'
  /** 'file-full': a file was written without the state, which had no room in it (`stampInto`). Told once, for as long as the workbook is open */
  /** 'not-back': an undo brought these back without what somebody else had written there */
  cells?: string[]
  /** 'left-out': some of what was written on this sheet is nowhere any more */
  sheet?: string
  /** true = the change will never reach collaborators; false = retrying */
  permanent: boolean
  /** how many ops (or patches) were abandoned */
  ops: number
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

/**
 * Actor id: fresh per SESSION INSTANCE, deliberately — a reloaded tab is a new
 * replica with empty CRDT state, and the engine skips "own" ops on apply, so
 * reusing an id would make relay replay of the previous incarnation's ops a
 * no-op. Random ids sidestep the whole class.
 */
const tabActor = (): string => Math.random().toString(36).slice(2, 10)

const HEARTBEAT_MS = 5000
const ASK_AGAIN_MS = 10_000
/** …how often for an edit that somebody's later ones wait for, and that nobody may have */
const EDIT_ASKS = 6
/** …how often for a sheet, and how long one who has not all of it leaves the answer to others */
const ASKS = 2, LEND_AFTER_MS = 1000, WANT_MS = 2500, GIVE_MAX = 20_000_000
const TELL_AGAIN_MS = 60_000
/** which versions put back this browser has told of, or made; and how long the next notice about one waits */
const VERSIONS_TOLD = 'bento-dash-versions-told', VERSION_PAUSE_MS = 3_000
const keyOf = (o: Op): string => `${o.a}:${o.s}`
const PEER_TTL_MS = 13000
/** a backup is at most a few saves old */
const VERSIONS_KEPT = 4
/** a selection drag sends at most this often (leading and trailing edge) */
const SEL_THROTTLE_MS = 100

export class SyncSession {
  /** this copy's name in the session; a new one for every workbook it takes in */
  actor: string
  /** …and it has one: row ids are minted from it (main.ts) */
  onActor?: (actor: string) => void
  state!: DashSync
  private store: Store
  private docId = ''
  private log: Op[] = []
  /** `actor:seq` of every op in the log, and of those the relay is known to hold */
  private known = new Set<string>()
  private stored = new Set<string>()
  private askedAt = 0
  private askTimer: ReturnType<typeof setTimeout> | null = null
  private transports: Transport[] = []
  private peersMap = new Map<string, Peer>()
  private applying = false
  private heartbeat: number | null = null
  private peerListeners = new Set<() => void>()
  private noticeListeners = new Set<(n: SyncNotice) => void>()
  private makeExtraTransports: Array<(docId: string, onFrame: (f: Frame) => void) => Transport> = []
  /** what the room's own snapshot covers, as last replayed */
  private roomHas: Record<string, number> = {}
  /** the room's snapshot and the edits after it, until the replay is over */
  private held: { doc: DashDoc; state: SyncStateJSON; tail: Op[] } | null = null
  /** this document changed in a way no edit says: its state describes another one */
  private tainted = false
  /** …and the edits that there were until then: what they say was put away with the content */
  private putAway = new Set<string>()
  private bornWithCollab = false
  private explicitShare = false
  /** the current sheet, for presence — view state, never in the document */
  sheet = ''
  /** this person's cursor and range on `sheet`, for presence — view state too */
  private selNow: PresenceSel | null = null
  private pushSel = throttle(() => this.pushPresence(), SEL_THROTTLE_MS)

  constructor(store: Store) {
    this.store = store
    this.actor = tabActor()
    this.attach()
    this.tapStore()
    if (typeof window !== 'undefined') {
      window.addEventListener('beforeunload', () => this.broadcast({ t: 'bye', a: this.actor }))
    }
  }

  // --- lifecycle -----------------------------------------------------------

  /**
   * Should this workbook auto-connect on open? Only if it ARRIVED carrying
   * collab credentials or the user opted in this session — and, either way, only
   * if they are switched on (`sharingOn`): a new workbook's are minted off, so
   * saving and reopening it contacts nobody (PLATFORM §5).
   */
  shareEligible(): boolean {
    return this.bornWithCollab || this.explicitShare
  }

  enableSharing() {
    this.explicitShare = true
    this.wasShared = true
  }

  /** Others may have this workbook: it is shared, or it was, and was stopped. Then what is done here is kept so that it can reach them when it is live again. */
  get onceShared(): boolean { return this.wasShared || collabOf(this.store.doc)?.on === true }
  private wasShared = false
  /** the room has been read since this file was opened */
  private wasLive = false

  /** What a file says of its formulas is looked through while nobody does anything, a few milliseconds at a
   *  time: the first key in a file of a hundred thousand of them waited for all of it. */
  private readAhead(state: DashSync): void {
    if (typeof document === 'undefined') return
    const go = (): void => { if (this.state === state && state.readSome(8)) next() }
    const next = (): void => { if (typeof requestIdleCallback === 'function') requestIdleCallback(go, { timeout: 500 }); else setTimeout(go, 30) }
    next()
  }

  private attach() {
    this.before = undefined
    this.docId = this.store.doc.docId
    const doc = this.store.doc
    if (doc.collab && typeof doc.collab !== 'object') delete doc.collab // (a damaged file)
    this.bornWithCollab = !!doc.collab
    this.declined = false
    this.explicitShare = false
    if (!doc.collab) void this.ensureCollab()
    const saved = this.savedState(doc)
    this.wasLive = false
    this.sinceStopped = saved && collabOf(doc)?.on === false ? { had: saved.had ?? { ...saved.vv }, ...(saved.ver ? { ver: saved.ver } : {}) } : {}
    this.wasShared = !!saved || (!!collabOf(doc) && collabOf(doc)!.on !== false)
    // it belongs in the file; here, `state` is the one that is kept up to date
    // (a new object: a swap can hand the same one in twice)
    if (collabOf(doc)?.sync !== undefined) { const { sync: _s, ...c } = collabOf(doc)!; doc.collab = c as DashDoc['collab'] }
    this.log = []
    this.known.clear()
    this.stored.clear()
    this.roomHas = {}
    this.held = null
    if (this.askTimer) clearTimeout(this.askTimer)
    if (this.lendTimer) clearTimeout(this.lendTimer)
    if (this.wantTimer) clearTimeout(this.wantTimer)
    if (this.clashTimer) clearTimeout(this.clashTimer)
    if (this.askedTimer) clearTimeout(this.askedTimer)
    this.askTimer = this.lendTimer = this.wantTimer = this.askedTimer = null
    this.asked.clear()
    for (const l of [this.gaveNow, this.wantedFor, this.leftOut, this.gaveUp, this.heardHas, this.askedFor, this.lent, this.poorer, this.replayed]) l.clear()
    this.tainted = false
    this.putAway.clear()
    this.toldFull = false
    this.begun = false
    this.edited = false
    this.versions = saved?.h ? [saved.h] : []
    if (saved) {
      // saved during/after a shared session: restore the CRDT state so our
      // offline edits carry real registers, relay replay dedups by version
      // vector, and a snapshot exchange can merge the fork BOTH ways
      const { h: _h, log, ...state } = saved
      this.state = DashSync.fromJSON(this.actor, state, doc)
      this.remember(log ?? [])
      for (const o of this.log) if (o.op === 'set' && o.of !== undefined) this.leftOut.add(o.of)
      this.begun = true
    } else {
      this.state = new DashSync(this.actor)
    }
    this.state.adopt(doc)
    this.state.onLines = (s, own) => {
      if (!own) linesMoved(this.store.doc, s) // (one's own the store has said)
      // their cursors are on the cells they were on; each says so itself in a moment
      const m = shiftReader(s.sheet, s.axis, s.at, s.count, { id: () => undefined, name: () => undefined }), k = s.axis === 'row' ? 'r' as const : 'c' as const
      for (const p of this.peersMap.values()) {
        if (p.sheet !== s.sheet || p.sel?.k !== 'cv') continue
        p.sel = { ...p.sel, [k]: m.near(s.sheet, s.axis, p.sel[k]), [`${k}0`]: m.near(s.sheet, s.axis, p.sel[`${k}0`]), [`${k}1`]: m.near(s.sheet, s.axis, p.sel[`${k}1`]) }
      }
      for (const f of this.lineListeners) f(s, own)
    }
    this.state.onTaken = (s) => this.onTaken?.(s)
    this.state.onOutsorted = (sheet) => this.onOutsorted?.(sheet)
    this.state.onSeats = (s) => {
      for (const p of this.peersMap.values()) if (p.sheet === s.sheet && p.sel?.k === 'cv') { const r = s.to(p.sel.r, p.sel.c); if (r >= 0 && p.sel.r0 === p.sel.r1) p.sel = { ...p.sel, r, r0: r, r1: r } }
      for (const f of this.seatListeners) f(s)
    }
    this.state.onKept = (s) => this.onKept?.(s)
    this.state.onRefused = (x) => this.onRefused?.(x)
    this.readAhead(this.state)
    this.peersMap.clear()
    this.emitPeers()
    for (const tr of this.transports) tr.close()
    this.transports = [new BroadcastTransport(this.docId, (f) => this.onLocalFrame(f))]
    for (const mk of this.makeExtraTransports) this.transports.push(mk(this.docId, (f) => this.onRelayFrame(f)))
    this.hello()
    if (this.heartbeat) clearInterval(this.heartbeat)
    this.heartbeat = (globalThis as { setInterval: typeof setInterval }).setInterval(() => {
      this.pushPresence()
      this.sweepPeers()
    }, HEARTBEAT_MS) as unknown as number
  }

  /** The state a file came with, if it is one and describes this content. A file is
   *  untrusted: whatever is wrong with it, the workbook opens. */
  private savedState(doc: DashDoc): SavedSync | null {
    const c = collabOf(doc)
    if (!c?.sync) return null
    try {
      const saved = readState(c.sync, true)
      return saved && saved.h === contentHash(doc) ? saved : null
    } catch (err) {
      console.warn('[bento-sync] the file’s sync state cannot be read; opening without it:', String((err as Error)?.message ?? err))
      return null
    }
  }

  /**
   * Before the first edit, of ours or anybody's: note what this copy began from.
   * Every copy of one file notes the same. Not on opening, which would read a
   * large workbook through for somebody who only looks at it.
   */
  private begin() {
    if (this.begun) return
    this.begun = true
    this.state.origin = contentHash(this.store.doc)
    this.wasFile(this.state.origin)
  }
  private begun = false

  /**
   * The versions of the file that what is on screen was built on: the one opened, and
   * the ones written since. A crash backup names them (main.ts), as hashes, and is put
   * back as edits only into one of them (recovery.ts).
   */
  versions: string[] = []
  private wasFile(h: string) {
    const [opened, ...since] = this.versions
    if (opened === undefined) this.versions = [h]
    else if (h !== opened) this.versions = [opened, ...[...since.filter((x) => x !== h), h].slice(1 - VERSIONS_KEPT)]
  }
  /** A file holds this copy of the workbook. Not every save writes one. */
  wrote(doc: DashDoc) {
    if (doc.docId === this.docId) this.wasFile((collabOf(doc)?.sync as SavedSync | undefined)?.h ?? contentHash(doc))
  }
  /** has this person changed anything since the workbook was opened? */
  edited = false

  /**
   * The work a crash backup holds, as edits of the file it was made from; null when
   * edits cannot say it. `file` is the file as it was opened, with its own state: not
   * what is on screen, which may be the room's by now. Nothing is changed yet.
   */
  planRestore(file: DashDoc, backup: DashDoc): Op[] | null {
    const saved = this.savedState(file)
    if (saved) { const { h: _h, log: _l, ...state } = saved; return mintDiff(file, state, heard(state.lamport) + 1, backup) }
    return mintDiff(file, null, 1, backup)
  }

  /**
   * ANOTHER VERSION OF A SHARED WORKBOOK, as edits of what is there now: an earlier one that is put back, or content that is pasted. In place of the content it
   * reached nobody, two people went on in different workbooks, and what was typed after it could stand in another cell for the others. Null when edits
   * cannot say it. What this person had heard of is taken back; whoever wrote something they had not heard of is told, as always (clash.ts).
   */
  planVersion(target: DashDoc): Op[] | null {
    this.begin()
    return mintDiff(this.store.doc, JSON.parse(JSON.stringify(this.state.toJSON(true))) as SyncStateJSON, heard(this.state.lamport) + 1, target, [], this.state.putAwaySheets())
  }
  /** Of a file whose sharing was stopped: how far this person had heard when it was closed, and the version they put back meanwhile. Sent with the state until they write again (`SyncStateJSON.had`) */
  private sinceStopped: Pick<SyncStateJSON, 'had' | 'ver'> = {}
  /** somebody else has put another version here, or has taken that back (`undone`) */
  onVersion?: (v: { name: string; at: number | null; undone: boolean }) => void
  /** Told once in this browser, also when an older file is opened again; and of many at once, only the last */
  private versionBy(ops: Op[]) {
    for (const o of ops) {
      if (Array.isArray(o.ver) && o.s > (this.state.vv[o.a] ?? 0) && validOp(o as unknown)) this.versionSaid(keyOf(o), ...o.ver)
    }
  }
  private versionSaid(key: string, name: unknown, at: unknown, undone?: unknown) {
    if (this.versionNew(key)) {
      this.versionDue = { name: presenceName(name), at: typeof at === 'number' && Number.isFinite(at) && Math.abs(at) < 8.64e15 ? at : null, undone: undone === true }
    }
    if (this.versionDue && !this.versionTimer) this.tellVersion()
  }
  private versionDue: { name: string; at: number | null; undone: boolean } | null = null
  private versionTimer: ReturnType<typeof setTimeout> | null = null
  private tellVersion() {
    const v = this.versionDue
    this.versionDue = this.versionTimer = null
    if (!v) return
    this.onVersion?.(v)
    this.versionTimer = setTimeout(() => this.tellVersion(), VERSION_PAUSE_MS)
    ;(this.versionTimer as { unref?: () => void }).unref?.()
  }
  private versionsTold = new Set<string>()
  private versionNew(key: string): boolean {
    const k = key.slice(0, 80), kept = lsJson<unknown>(VERSIONS_TOLD, []), l = Array.isArray(kept) ? kept.filter((x): x is string => typeof x === 'string') : []
    if (this.versionsTold.has(k) || l.includes(k)) return false
    this.versionsTold.add(k)
    lsSetJson(VERSIONS_TOLD, [...l, k].slice(-50))
    return true
  }

  /**
   * Make those edits: here, for everybody, and in what is kept for a room that is not
   * connected. Returns the way back, or null when nothing on screen changed. It is
   * edits too, as old as the ones it takes back, so what anybody did since stays, and
   * so does what the room turns out to have held already.
   */
  restore(ops: Op[], when?: { at: number | null }): (() => boolean) | null {
    if (when && ops.length) { ops[0].ver = [this.presence().name, when.at]; this.versionNew(keyOf(ops[0])) }
    const kept = this.sinceStopped.ver
    if (when && ops.length && collabOf(this.store.doc)?.on === false) this.sinceStopped.ver = [keyOf(ops[0]), ...ops[0].ver!.slice(0, 2)] as NonNullable<SyncStateJSON['ver']>
    const before = JSON.stringify(this.store.doc), open = this.store.doc
    this.makeHere(ops)
    const after = JSON.parse(JSON.stringify(this.store.doc)) as DashDoc
    const was = JSON.parse(before) as DashDoc
    if (sameContent(was, after)) return null
    // (sheets that go with these edits are shown again by the way back, as they were when they went)
    const gone = was.sheets.filter((s) => !after.sheets.some((x) => x.id === s.id)).map((s) => s.id)
    const state = JSON.stringify(this.state.toJSON(gone.length > 0)), away = JSON.stringify(Object.fromEntries(Object.entries(this.state.putAwaySheets()).filter(([id]) => gone.includes(id))))
    return () => {
      if (this.store.doc !== open || this.store.readOnly) return false
      const back = mintDiff(after, JSON.parse(state) as SyncStateJSON, ops[0].l, was, ops, JSON.parse(away) as Record<string, Sheet>)
      if (when && back?.length) { back[0].ver = [this.presence().name, when.at, true]; this.versionNew(keyOf(back[0])) }
      if (back && this.sinceStopped.ver?.[0] === keyOf(ops[0])) this.sinceStopped.ver = kept
      if (back) this.makeHere(back)
      return !!back
    }
  }
  /** somebody's edits, made in this window: `restore` and its undo */
  private makeHere(ops: Op[]) {
    this.begin()
    this.clash.heard(ops, true)
    this.remember(ops)
    this.applying = true
    try {
      if (this.state.apply(this.store.doc, ops).changed) this.afterRemoteChange(false, true)
    } finally {
      this.applying = false
    }
    this.broadcast({ t: 'ops', a: this.actor, ops })
    this.want() // (a row that is back with the version may have something in it that this file had left out as deleted: the others have it)
  }
  /** rows or columns were put in on screen, or taken out; `own`: by this person */
  /** somebody else sorted a list (crdt.ts) */
  onSeats(fn: (s: { sheet: string; to: (row: number, col: number) => number }) => void) { this.seatListeners.add(fn) }
  private seatListeners = new Set<(s: { sheet: string; to: (row: number, col: number) => number }) => void>()
  onOutsorted?: (sheet: string) => void
  onLines(fn: (s: { sheet: string; axis: 'row' | 'col'; at: number; count: number }, own: boolean) => void) { this.lineListeners.add(fn) }
  private lineListeners = new Set<(s: { sheet: string; axis: 'row' | 'col'; at: number; count: number }, own: boolean) => void>()
  /** …with something in them that this person had just typed */
  onTaken?: (s: { sheet: string; axis: 'row' | 'col' | 'sheet' | 'range' | 'type'; at: number; said: string[]; /** (the names of columns whose type this person has changed) */ retyped?: true }) => void
  /** an undo left rows or columns that somebody else has filled */
  onKept?: (s: { axis: 'row' | 'col' | 'cell'; count: number }) => void
  /** an undo step was not made: it would take away what somebody else did since */
  onRefused?: DashSync['onRefused']
  /** the room has been replayed into this workbook */
  onJoined?: () => void

  private async ensureCollab() {
    if (this.store.doc.collab) return
    const creds = await mintCollab()
    if (!this.store.doc.collab) { this.store.doc.collab = creds; this.store.touch() }
  }

  // --- the patch tap --------------------------------------------------------

  /**
   * Intercept the store's write verbs.
   *
   * `store.beforePatch` is the real hook: called from `commit`, `runEdit` AND
   * `invert` with the patches about to be applied, and able to replace the
   * list. `afterPatch` is its other half — the CRDT mints ops from the
   * PRE-state (a delete has to be read before it displaces anything) and
   * settles once the document has moved.
   *
   * INVERT IS WHY IT EXISTS. Wrapping the two public verbs on the instance
   * covers every edit the UI makes and cannot see undo or redo, which apply
   * their inverses through a private path — so undo used to fall back to
   * broadcasting a whole state snapshot: correct, and enormously heavier than
   * the two ops it stood in for. The wrapper below is kept for a store that
   * predates the hook.
   */
  private tapStore() {
    this.store.lineKeeper = { mark: (run) => this.state.lineMark(run), now: (p, m) => this.state.remap(this.store.doc, p, m) }
    const store = this.store as Store & {
      beforePatch?: (fn: (patches: Patch[]) => Patch[] | void, opts?: { undo?: boolean }) => () => void
      afterPatch?: (fn: () => void) => () => void
    }
    if (typeof store.beforePatch === 'function' && typeof store.afterPatch === 'function') {
      store.beforePatch((patches) => this.localPatches(patches), { undo: true })
      store.afterPatch(() => this.afterLocal())
      this.followReplacement()
      return
    }
    const commit = store.commit.bind(store)
    const runEdit = store.runEdit.bind(store)
    const undo = store.undo.bind(store)
    const redo = store.redo.bind(store)
    const replaceDoc = store.replaceDoc.bind(store)
    store.commit = (patches: Patch | Patch[]) => {
      const list = this.localPatches(Array.isArray(patches) ? patches : [patches])
      if (list.length) commit(list)
      this.afterLocal()
    }
    store.runEdit = (cellKey: string, patch: Patch | Patch[]) => {
      const list = this.localPatches(Array.isArray(patch) ? patch : [patch])
      if (list.length) runEdit(cellKey, list)
      this.afterLocal()
    }
    store.undo = () => {
      const ok = undo()
      if (ok) this.shipSnapshot()
      return ok
    }
    store.redo = () => {
      const ok = redo()
      if (ok) this.shipSnapshot()
      return ok
    }
    store.replaceDoc = (next: DashDoc) => {
      replaceDoc(next)
      // a wholesale replacement re-keys everything; re-adopt and tell the room
      this.attach()
      this.shipSnapshot()
    }
  }

  /**
   * A SESSION BELONGS TO ONE WORKBOOK. When another one takes its place — a fork
   * ("Save as new workbook…"), a file dropped onto the window — leave the room
   * and start again as that file would on opening. Staying connected sent every
   * edit of the new workbook to the people in the old one's room, under a Share
   * button that said nobody was there.
   *
   * The ROOM says which workbook it is. Content replaced under the same room (a
   * JSON round trip, a restored version, an import) stays in its session.
   */
  private followReplacement() {
    const store = this.store
    const replace = store.replaceDoc.bind(store)
    // A swap can come in two steps (about.ts `replaceWorkbook` carries a sheet
    // over first): the second, in the same turn, is adopted afresh too.
    let swapping = false
    store.replaceDoc = (next: DashDoc) => {
      const was = collabOf(store.doc)
      let will = collabOf(next)
      // a copy from before the first share: this window has the keys that took the place of those
      if (was && will && will.room !== was.room && was.ownerPriv && (this.moved.get(was.room)?.room ?? cameFrom(was.room)) === will.room) {
        next.collab = { ...withKeys(will, was), on: was.on } as DashDoc['collab']
        will = collabOf(next)
        queueMicrotask(() => store.markUnsaved())
      }
      const from = was?.room, to = will?.room
      // The same workbook, from before the switch was last used here: the switch
      // is this window's. Following the copy's left a live window connected under
      // "Not live", and would undo "Stop sharing".
      if (was && will && from && from === to && (was.on !== false) !== (will.on !== false)
        && (was.on !== false || this.declined)) {
        will.on = was.on
        queueMicrotask(() => store.markUnsaved())
      }
      // …and one that was not joins if the copy says it is shared, as on opening
      const other = from !== to || !!will?.sync || (from === undefined && store.doc.docId !== next.docId) || (was?.on === false && will?.on !== false)
      if (!other && !swapping) {
        // (its rows and columns are named as it says)
        if (next !== store.doc) this.state.readLinesOf(next, true)
        if (next !== store.doc) { this.edited = true; this.tainted = true; this.putAway = new Set(this.log.map((o) => `${o.a}:${o.s}`)); this.begun = true; this.state.origin = undefined }
        replace(next)
        return
      }
      if (!swapping) {
        this.broadcast({ t: 'bye', a: this.actor })
        swapping = true
        queueMicrotask(() => { swapping = false; this.onAttach?.() })
      }
      // hung up BEFORE the store changes: its listeners run inside `replace`
      for (const tr of this.transports) tr.close()
      this.transports = []
      replace(next)
      this.actor = tabActor()
      this.proofs = new KeyProofs()
      this.onActor?.(this.actor)
      this.attach()
    }
  }

  /** another workbook took the place of this one, and the session is its own now */
  onAttach?: () => void

  /**
   * Mint ops for patches the store is about to apply, and drop the ones that
   * cannot be committed into a live session (see crdt.committable — an edit
   * naming a row or column a collaborator has deleted lands here and nowhere
   * else). Returns the patches that survived.
   */
  private localPatches(patches: Patch[]): Patch[] {
    // An edit made while somebody else's is being taken in (a field that the redrawing closed) would be on this copy
    // and on no other. It is made a moment later, as any other.
    if (this.applying) { queueMicrotask(() => this.store.commit(patches)); return [] }
    const doc = this.store.doc
    const list = committableList(doc, patches)
    if (list.length !== patches.length) {
      this.emitNotice({ code: 'patch-refused', permanent: true, ops: patches.length - list.length })
    }
    if (!list.length) return list
    // (they have heard of more by now, also when they have stopped again; of the version the others have heard only when it is live)
    if (this.wasLive && !this.replaying) this.sinceStopped = this.inRoom() || !this.sinceStopped.ver ? {} : { ver: this.sinceStopped.ver }
    this.edited = true
    this.begin()
    const ops = this.state.local(doc, list)
    if (ops.length) {
      this.clash.local(ops)
      this.remember(ops)
      this.broadcast({ t: 'ops', a: this.actor, ops })
    }
    return list
  }

  /** after the store has applied a local commit: let parked remote ops land */
  private afterLocal() {
    this.clash.wroteNow()
    const order = [...this.state.untie(this.store.doc), ...this.state.rescue(this.store.doc)]
    if (order.length) {
      this.remember(order)
      this.broadcast({ t: 'ops', a: this.actor, ops: order })
    }
    this.state.settle(this.store.doc)
    this.want()
    if (this.state.unsynced) {
      // a patch this engine cannot express as ops — ship the whole state
      // rather than let an edit the user believes landed reach nobody
      this.state.unsynced = false
      this.state.origin = undefined
      this.shipSnapshot()
    }
  }

  private shipSnapshot(to: Transport[] = this.transports, must: boolean | 'fits' = false) {
    const s = this.snapshot()
    for (const tr of to) tr.send({ t: 'snap', a: this.actor, doc: s.doc, state: s.state, pv: SYNC_V }, must)
  }

  /** Does another window on this computer lack an edit that only our state still
   *  tells of? The log holds this session's edits and the ones not delivered. */
  private onlyInState(vv: Record<string, number>): boolean {
    return Object.entries(this.state.vv).some(([a, s]) => {
      for (let i = (vv?.[a] ?? 0) + 1; i <= s; i++) if (!this.known.has(`${a}:${i}`)) return true
      return false
    })
  }
  private tell(vv: Record<string, number>) {
    if (this.onlyInState(vv)) this.shipSnapshot(this.transports.filter((t) => t.kind === 'local'))
  }

  /** register a factory for an additional transport (the online relay) */
  addTransport(mk: (docId: string, onFrame: (f: Frame) => void) => Transport): Transport {
    this.makeExtraTransports.push(mk)
    const tr = mk(this.docId, (f) => this.onRelayFrame(f))
    this.transports.push(tr)
    this.broadcast({ t: 'hello', a: this.actor, vv: this.state.vv, p: this.presence() })
    this.proveAfterHello()
    return tr
  }

  removeTransport(tr: Transport) {
    tr.close()
    this.transports = this.transports.filter((x) => x !== tr)
    this.makeExtraTransports = []
    // what the room has not got yet: a live window beside this one passes it on
    const left = this.log.filter((o) => !this.isStored(o))
    if (left.length && copyCanWrite(collabOf(this.store.doc))) this.send({ t: 'ops', a: this.actor, ops: left })
  }

  get transportKinds(): string[] {
    return this.transports.map((t) => t.kind)
  }

  /** Sharing was turned on here: say so to this workbook's other windows. */
  announceSharing(room: string) {
    this.declined = false
    // (one that follows another is live since that one is)
    this.sharedAt = this.followed ?? Date.now()
    this.followed = undefined
    this.toWindows({ t: 'share', a: this.actor, room, at: this.sharedAt, ...(this.moved.has(room) ? { keys: this.moved.get(room)! } : {}) })
  }
  /** Access to this room was reset here. No key goes along. */
  announceReset(room: string, keys?: SealedKeys) {
    if (!keys) this.resets.add(room) // (a window opened later from an older file is told: the browser may keep no record)
    this.toWindows({ t: 'share', a: this.actor, room, reset: true, ...(keys ? { keys } : {}) })
  }
  private resets = new Set<string>()
  private toWindows(f: ShareFrame) { this.transports.find((t) => t.kind === 'local')?.send({ ...f, pv: SYNC_V }) }

  /** "Stop sharing" was chosen in THIS window: another one going live is no reason to undo it. */
  declineSharing() { this.declined = true }
  private declined = false

  /** another window of this workbook turned sharing on */
  onShared?: () => void
  /** Access to the room of this copy was reset in this browser, so it is off and stays off (`staysOff`). Told once, and
   *  whenever somebody tries to share it. `own`: it can take new keys, as it was not made for somebody else. */
  onReset?: (own: boolean) => void

  /** rooms that this workbook got at its first share, with what tells another window (the kernel's `nextKeys`) */
  private moved = new Map<string, SealedKeys>()
  /** the block before that, for `tie` */
  private before: CollabBlock | undefined
  /** did this window get the keys that a workbook gets with its first share, here or in another window? (`shared` is not in those any more) */
  get firstTime(): boolean { return this.before?.shared === false }
  private sharedAt = 0
  private followed: number | undefined

  /** The first share: this workbook goes on with new keys. */
  takeKeys({ creds, sealed }: NextKeys) {
    this.before = collabOf(this.store.doc)
    this.moved.set(creds.room, sealed)
    noteFrom(creds.room, sealed.room)
    this.store.doc.collab = { ...withKeys(this.before!, creds), on: false } as DashDoc['collab']
    this.forgetRoom()
  }

  /** Two windows shared this workbook for the first time within moments, each with keys of its own: a record is not in
   *  another window's storage at once. The lower room wins, and the other window moves there. Nobody has a copy yet. */
  private tie(f: ShareFrame, c: CollabBlock): boolean {
    const mine = this.moved.get(c.room)
    if (c.on === false || !mine || !f.keys || !this.before || c.room === f.room || mine.room !== f.keys.room || !this.sharedAt || !(Math.abs(this.sharedAt - Number(f.at)) <= AT_ONCE_MS)) return false
    if (c.room < f.room) {
      keepKeys(mine)
      this.toWindows({ t: 'share', a: this.actor, room: c.room, at: this.sharedAt, keys: mine })
      return true
    }
    const before = this.before, keys = f.keys
    void openKeys(before, keys).then((creds) => {
      if (creds?.room !== f.room || wasReset(f.room) || collabOf(this.store.doc) !== c || c.on === false) return // (no key of theirs: this one stays)
      keepKeys(keys)
      this.moved.delete(c.room)
      switchOff(this, this.store)
      this.store.doc.collab = { ...withKeys(c, before), on: false, shared: false } as DashDoc['collab']
      this.takeKeys({ creds, sealed: keys })
      this.follow(f)
    })
    return true
  }

  /** Another window is live under keys that this one does not have: with those it had before the first share it can
   *  read them, from the message or from the record in this browser. */
  private async moveTo(f: ShareFrame) {
    const old = collabOf(this.store.doc)
    if (!old || old.on !== false || old.shared !== false || !old.ownerPriv || wasReset(f.room)) return
    const creds = f.keys ? await openKeys(old, f.keys) : null
    const next = creds ? { creds, sealed: f.keys! } : await keptKeys(old)
    if (next?.creds.room !== f.room || collabOf(this.store.doc) !== old || old.on !== false || this.declined || wasReset(f.room)) return
    this.takeKeys(next)
    this.store.markUnsaved()
    this.follow(f)
  }

  private toldReset: unknown
  /** Was access reset since this copy got its keys? Then it is switched off, and its user told: once, or each time they
   *  `asked` for sharing. What was typed stays, and its other windows. (The kernel's rule and name.) */
  staysOff(asked = false): boolean {
    const c = collabOf(this.store.doc)
    if (!c || !hasOldKeys(c)) return false
    this.declined = true
    // (opening it is no edit, and who only reads has nothing to save)
    switchOff(this, this.store, c.role !== 'reader' && this.transports.some((x) => x.begun))
    if (asked || this.toldReset !== c) { this.toldReset = c; this.onReset?.(ownCopy(c)) }
    return true
  }
  private heardReset(f: ShareFrame, c: CollabBlock) {
    if (f.keys) { // nobody had shared it: other keys, and still not shared
      if (c.room !== f.room || !neverSharedYet(c) || !c.ownerPriv) return
      void openKeys(c, f.keys).then((creds) => {
        if (!creds || collabOf(this.store.doc) !== c || !neverSharedYet(c)) return
        this.store.doc.collab = { ...withKeys(c, creds), on: false, shared: false } as DashDoc['collab']
        this.store.markUnsaved()
      })
      return
    }
    hearReset(f.room)
    if (this.resets.size < 50) this.resets.add(f.room) // (this one tells the windows opened later, too)
    this.staysOff()
  }

  /** go live as the other window did */
  private follow(f: ShareFrame) {
    this.followed = Number.isSafeInteger(f.at) ? f.at : undefined
    if (!offlineEnabled()) { this.onShared?.(); return }
    // (in offline mode it is shared as the other one is, and joins when that ends)
    const c = collabOf(this.store.doc)
    if (!c || c.on !== false) return
    const never = c.shared === false || this.firstTime
    c.on = true
    delete c.shared
    this.sharedAt = this.followed ?? 0
    this.keepBack(never)
    this.enableSharing()
    this.store.markUnsaved()
  }

  /**
   * A frame from another window on this computer. One workbook open in two
   * windows is one workbook: with sharing turned on in the first only, the
   * second's edits showed there but were not passed on, and saving the second
   * wrote the file as not shared.
   */
  private onLocalFrame(f: Frame) {
    if (f && typeof f === 'object' && f.t === 'share') {
      const c = collabOf(this.store.doc)
      if (f.pv !== SYNC_V || typeof f.room !== 'string' || !c?.room) return
      if (f.reset) { this.heardReset(f, c); return }
      if (this.tie(f, c) || c.on !== false || this.declined || hasOldKeys(c)) return
      if (c.room !== f.room) { void this.moveTo(f); return }
      // (one that is opened with sharing stopped in its file stays off)
      if (f.late && c.shared !== false) return
      delete c.shared
      this.follow(f)
      return
    }
    this.onFrame(f)
    if (f?.t === 'ops' && f.alone && f.pv === SYNC_V && Array.isArray(f.ops) && this.inRoom() && copyCanWrite(collabOf(this.store.doc))) for (const tr of this.transports) if (tr.kind !== 'local') tr.send({ t: 'ops', a: this.actor, ops: f.ops, pv: SYNC_V })
    if (f?.t === 'hello' && f.pv === SYNC_V) for (const room of this.resets) this.toWindows({ t: 'share', a: this.actor, room, reset: true })
    // A window opened since, from a file as it was before the first share: it is live too, and does not save that over this
    const c = f?.t === 'hello' && f.pv === SYNC_V ? collabOf(this.store.doc) : undefined
    if (c?.room && c.on !== false && c.ownerPriv) this.toWindows({ t: 'share', a: this.actor, room: c.room, at: this.sharedAt, late: true, ...(this.moved.has(c.room) ? { keys: this.moved.get(c.room)! } : {}) })
  }

  // --- remote frames --------------------------------------------------------

  /** A frame off the relay: what it carries, the relay holds. */
  private onRelayFrame(f: Frame) {
    if (f && f.t === 'ops' && Array.isArray(f.ops)) this.delivered(f.ops)
    // one that was stored: what it covers, the room has
    if (f && f.t === 'snap' && this.replaying) for (const [a, s] of Object.entries(f.state?.vv ?? {})) if (typeof s === 'number') this.replayHas[a] = Math.max(this.replayHas[a] ?? 0, s)
    this.onFrame(f, true)
  }

  /** The relay holds these edits: everyone who joins is sent them. Says when the room should have a new snapshot:
   *  'soon' when one is about a sheet that is deleted (what was on it should leave the room, with the edits that a
   *  snapshot takes the place of), 'now' when one shows a sheet again (the room's snapshot has not got it). */
  delivered(ops: Op[]): 'now' | 'soon' | undefined {
    let old = false, back = false
    for (const o of ops) {
      this.stored.add(keyOf(o))
      const id = o && typeof o === 'object' ? sheetOf(o) : undefined
      if (typeof id !== 'string') continue
      if (this.replaying) this.replayed.add(id)
      old ||= this.state.hidden(id)
      back ||= o.op === 'und'
    }
    return back ? 'now' : old ? 'soon' : undefined
  }
  /** the sheets that the edits stored in the room are about */
  private replayed = new Set<string>()

  private isStored(o: Op): boolean {
    return this.stored.has(keyOf(o)) || o.s <= (this.roomHas[o.a] ?? 0)
  }

  private remember(ops: Op[]) {
    for (const o of ops) {
      const k = keyOf(o)
      if (this.known.has(k)) continue
      this.known.add(k)
      if (typeof o?.a !== 'string' || !Number.isSafeInteger(o.s)) continue
      // (one that no copy takes has its number, and that is all that anybody needs of it: a file is refused with the rest)
      const fine: boolean = validOp(o as unknown)
      this.log.push(fine ? o : { a: o.a, s: o.s, l: Number.isSafeInteger(o.l) ? o.l : 0, op: 'set', k: 'modified' })
    }
  }

  /** Sharing begins: what was deleted before that is nobody else's business (`DashSync.keepBack`). */
  keepBack(never = false) {
    // (Never shared: nobody else has this workbook, and whoever gets it gets it with its state. So the edits up to here are for nobody, as in a file that was closed and opened again:
    // whoever asks for one of them, another window from an older file, is sent the state, `tell`. A file that was stopped by a version that wrote no state into it is not one of those: the keys say so.)
    if (never && !this.wasShared) { this.state.keepBeneath(); this.log = []; this.known.clear() }
    this.state.keepBack()
  }

  /** Ask for what is missing — not once per frame that arrives meanwhile, or a
   *  large edit on its way would be sent again for each of them.
   *
   *  For a sheet that is not all here (`lacking`) at most ASKS times, and then only when somebody else has come
   *  (`again`): it may be that nobody has the rest. */
  private ask(again = false) {
    const lack = this.state.lacking.slice(0, 500), at = new Set(lack.map((id) => this.state.shownSince(id)))
    // (a sheet that was not asked for yet is asked for now: somebody has just shown it again)
    const first = [...at].some((k) => !this.askedFor.has(k))
    if (first || again) this.asks = 0
    this.askedFor = at
    const more = lack.length > 0 && this.asks < ASKS
    const gap = this.state.gappedActors.map((a) => `${a} ${this.state.vv[a] ?? 0}`).sort().join()
    if (gap !== this.gapFor) { this.gapFor = gap; this.gapAsks = 0 }
    if (!more && (!gap || this.gapAsks >= EDIT_ASKS)) return
    const wait = first ? 0 : this.askedAt + ASK_AGAIN_MS - Date.now()
    if (wait <= 0) {
      this.askedAt = Date.now()
      this.send({ t: 'need', a: this.actor, vv: this.state.vv, ...(more ? { lack, has: this.hashes(lack) } : {}) })
      if (more) this.asks++
      if (gap) this.gapAsks++
    }
    if (more || wait > 0) this.askLater(wait > 0 ? wait : ASK_AGAIN_MS)
  }
  /** of the sheets that are here: who has just the same has nothing to give */
  private hashes(ids: string[]): Record<string, string> {
    return Object.fromEntries(this.store.doc.sheets.filter((s) => ids.includes(s.id)).map((s) => [s.id, sheetHash(s, this.state.whatIsKnown(s.id))]))
  }
  private askLater(ms: number, again = false) {
    this.askTimer ??= setTimeout(() => {
      this.askTimer = null
      if (this.state.gappedActors.length || (this.state.lacking.length && (again || this.asks < ASKS))) this.ask(again)
      else {
        for (const id of this.state.lacking) this.gaveUp.add(this.state.shownSince(id))
        this.tellLeftOut()
      }
    }, ms)
  }
  private asks = 0
  /** the edits that are waited for, and how often they were asked for */
  private gapFor = ''
  private gapAsks = 0
  /** who said to have a sheet that is not here, and which */
  private heardHas = new Set<string>()
  /** …and nobody had the rest */
  private gaveUp = new Set<string>()
  /** A sheet is asked for that is not here at all: the room may still hold the edits that made it, and a snapshot
   *  from here would take their place. (Not for good: nobody may have it.) */
  get waitsForSheet(): boolean { return this.state.missing.some((id) => !this.gaveUp.has(this.state.shownSince(id))) }
  private askedFor = new Set<string>()

  /** Sheets of which the file held edits that nobody was sent, and that it left out as deleted (`stampInto`):
   *  when one is there after all, and nobody has the rest, that is said. */
  private leftOut = new Set<string>()
  private tellLeftOut() {
    for (const id of this.state.lacking) {
      const s = this.leftOut.delete(id) && this.store.doc.sheets.find((x) => x.id === id)
      if (s) this.emitNotice({ code: 'left-out', permanent: true, ops: 0, sheet: s.name })
    }
  }

  /** Lines are back in which something was written that this copy has not got (`DashSync.gaps`): who has it sends that. */
  private clash = new Clashes(() => this.state, () => this.actor)
  private clashTimer: ReturnType<typeof setTimeout> | null = null
  /** This person wrote something at the same moment as somebody else, and theirs stands (clash.ts) */
  onClash?: (l: Clash[]) => void
  private clashLater() { this.clashTimer ??= setTimeout(() => this.clashNow(), 2000) }
  /** …and is told in a moment: nothing else need say it */
  get clashing(): boolean { return this.clashTimer !== null }
  clashNow() { if (this.clashTimer) clearTimeout(this.clashTimer); this.clashTimer = null; const l = this.clash.take(); if (l.length) this.onClash?.(l) }
  /** …how it is there by now (`at`: a cell of a spreadsheet as `A1`; `own`: this person has written there since), if the place is still there */
  placeNow(c: Clash): { at?: string; text: string; own: boolean } | undefined { const x = this.state.nowAt(c); return x && { at: x.at, text: x.f ?? text(x.v), own: !!x.r && x.r[1].split('!')[0] === this.actor } }

  private want(again = false, due = false) {
    const l = this.state.wants, first = l.some(([n, k, r]) => !this.wantedFor.has(`${n} ${k} ${r}`))
    if (!l.length) return
    if (first || again) this.wants = 0
    if (this.wants >= ASKS || (!first && !again && !due && Date.now() - this.wantedAt < WANT_MS)) return
    this.wantedFor = new Set(l.map(([n, k, r]) => `${n} ${k} ${r}`))
    this.wantedAt = Date.now()
    this.wants++
    for (let i = 0; i < l.length; i += 5000) this.send({ t: 'want', a: this.actor, list: l.slice(i, i + 5000) })
    this.wantTimer ??= setTimeout(() => { this.wantTimer = null; if (this.wants < ASKS) this.want(false, true); else this.tellUnmet() }, WANT_MS)
  }
  private wants = 0
  private wantedAt = 0
  private wantedFor = new Set<string>()
  private wantTimer: ReturnType<typeof setTimeout> | null = null
  private tellUnmet() { for (const { sheet, cells } of this.state.unmet()) this.emitNotice({ code: 'not-back', permanent: true, ops: 0, sheet, cells }) }
  private give(list: unknown) {
    let part: unknown[] = [], size = 0
    const out = (): void => { if (part.length) this.send({ t: 'give', a: this.actor, list: part }); part = []; size = 0 }
    const now = Date.now()
    // (an answer goes to everybody, so the same is not said twice in a moment; and nobody is made to say without end)
    if (now - this.gaveAt > WANT_MS * 0.8) { this.gaveAt = now; this.gaveNow.clear(); this.gaveSize = 0 }
    for (const e of this.state.give(list, this.asked)) {
      const k = `${e[0]}\u0000${e[1]}\u0000${e[2]}`
      if (this.gaveNow.has(k) || this.gaveSize > GIVE_MAX) continue
      this.gaveNow.add(k)
      const n = JSON.stringify(e).length
      this.gaveSize += n
      if (size + n > 200_000) out()
      part.push(e)
      size += n
    }
    out()
    if (this.asked.size) this.askedTimer ??= setTimeout(() => { this.askedTimer = null; const l = [...this.asked.values()]; this.asked.clear(); this.give(l); this.asked.clear() }, 600)
  }
  private gaveAt = 0
  private gaveSize = 0
  private gaveNow = new Set<string>()
  /** asked for by somebody who has a line back of which that has not been heard here yet */
  private asked = new Map<string, [string, string, [number, string]]>()
  private askedTimer: ReturnType<typeof setTimeout> | null = null
  private receive(list: unknown) {
    this.applying = true
    try {
      const res = this.state.receive(this.store.doc, list)
      if (this.giveBack() || res.changed) this.afterRemoteChange()
    } finally { this.applying = false }
  }

  /** when a sheet was last sent to somebody who had not got it, and which */
  private lentAt = 0
  private lent = new Set<string>()
  private lend(ids: string[]) {
    const keys = ids.map((id) => this.state.shownSince(id)), old = Date.now() - this.lentAt > ASK_AGAIN_MS
    if (!old && keys.every((k) => this.lent.has(k))) return
    if (old) this.lent.clear()
    for (const k of keys) this.lent.add(k)
    this.lentAt = Date.now()
    this.shipSnapshot(this.transports, 'fits')
  }
  /** Who may not have all of a sheet gives those who have a moment, and sends its own unless they did
   *  (or somebody sent the same). */
  private poorer = new Set<string>()
  private lendTimer: ReturnType<typeof setTimeout> | null = null
  private lendLater(ids: string[]) {
    for (const id of ids) this.poorer.add(id)
    this.lendTimer ??= setTimeout(() => this.lendRest(), LEND_AFTER_MS * (1 + Math.random()))
  }
  private lendRest() {
    if (this.lendTimer) clearTimeout(this.lendTimer)
    this.lendTimer = null
    const l = this.store.doc.sheets.map((s) => s.id).filter((id) => this.poorer.has(id))
    this.poorer.clear()
    if (l.length) this.lend(l)
  }
  private sent(f: SnapFrame) {
    const thin = new Set<unknown>(Array.isArray(f.state?.thin) ? f.state.thin : [])
    for (const id of this.poorer) {
      const theirs = f.doc?.sheets?.find?.((s) => s?.id === id)
      if (theirs && (!thin.has(id) || JSON.stringify(theirs) === JSON.stringify(this.store.doc.sheets.find((s) => s.id === id)))) this.poorer.delete(id)
    }
    // (an answer from one who has not all of it either is an answer)
    const lack = this.state.lacking
    if (lack.length && lack.every((id) => thin.has(id))) this.asks = ASKS
  }

  /** has somebody with an older dash (true), or a newer one, been here? Each is told once. */
  private others = new Set<boolean>()
  /** The room holds edits of an older dash, and nobody of them may be here to be told of: once, and not when that was said already. */
  private toldRoom = false
  private olderRoom(what: unknown): void {
    if (this.toldRoom || this.others.has(true)) return
    // (all of it is here: their file has been opened with this version)
    const has = (a: unknown, s: unknown): boolean => typeof a === 'string' && typeof s === 'number' && s <= (this.state.vv[a] ?? 0)
    if (Array.isArray(what) ? what.every((o) => has((o as Op | null)?.a, (o as Op | null)?.s)) : !!what && typeof what === 'object' && Object.entries(what).every(([a, s]) => has(a, s))) return
    this.toldRoom = true
    this.emitNotice({ code: 'older-room', permanent: true, ops: 0 })
  }
  /** whose frame is being read */
  private from = ''
  private onFrame(f: Frame, relay = false) {
    if (!f || typeof f !== 'object') return
    if (f.pv !== SYNC_V) { // old-protocol frame — ignore
      // (but whoever is here now with another version is there in vain, and does not see it: only this one can say so)
      if ((f.t === 'hello' || f.t === 'p') && isActor(f.a) && Number.isSafeInteger(f.pv) && !this.others.has(f.pv! < SYNC_V)) { this.others.add(f.pv! < SYNC_V); this.emitNotice({ code: f.pv! < SYNC_V ? 'older-dash' : 'newer-dash', permanent: true, ops: 0 }) }
      // (…or was: what the room has kept of their edits)
      else if ((f.t === 'ops' || f.t === 'snap') && Number.isSafeInteger(f.pv) && f.pv! < SYNC_V) this.olderRoom(f.t === 'ops' ? f.ops : f.state?.vv)
      return
    }
    // the sender keys the peer map and the follow state: a bounded token or nothing
    if (!isActor(f.a)) return
    if (f.a === this.actor) return
    this.from = f.a
    switch (f.t) {
      case 'hello': {
        // (somebody else is here, who may have what nobody had)
        if (!this.peersMap.has(f.a) && this.state.lacking.length) this.askLater(LEND_AFTER_MS * (1 + Math.random()), true)
        if (!this.peersMap.has(f.a)) { this.gapAsks = 0; this.want(true) }
        this.notePresence(f.a, f.p, f.kp)
        // answer so the newcomer learns us, catch them up from our log, AND
        // tell them our vv so ops they minted before connecting flow back
        this.pushPresence()
        this.send({ t: 'need', a: this.actor, vv: this.state.vv })
        // someone who joined over the relay was sent what it holds before they asked
        const missing = this.state.missingFor(this.log, f.vv).filter((o) => !relay || !this.isStored(o))
        if (missing.length) this.send({ t: 'ops', a: this.actor, ops: missing })
        if (!relay) this.tell(f.vv)
        break
      }
      case 'ops':
        this.applyRemote(f.ops)
        break
      case 'need': {
        const missing = this.state.missingFor(this.log, f.vv)
        if (missing.length) this.send({ t: 'ops', a: this.actor, ops: missing })
        // (no edit brings back a sheet that a file left out: `stampInto`)
        // (who has all of it answers; the room keeps one snapshot, and a poorer one is no good there)
        const poor = this.state.lacking, want = new Set<unknown>(Array.isArray(f.lack) ? f.lack : [])
        const here = want.size ? this.store.doc.sheets.map((s) => s.id).filter((id) => want.has(id)) : [], rest = here.filter((id) => poor.includes(id))
        if (rest.length < here.length) this.lend(here.filter((id) => !poor.includes(id)))
        const has = f.has && typeof f.has === 'object' ? f.has : {}, mine = this.hashes(rest), other = rest.filter((id) => !Object.hasOwn(has, id) || has[id] !== mine[id])
        if (other.length) this.lendLater(other)
        // (they have one of which there is nothing here: asked for, also when nobody had it before they came. Once for each of them, or two would ask each other without end)
        const theirs = poor.filter((id) => Object.hasOwn(has, id) && !this.store.doc.sheets.some((s) => s.id === id)).map((id) => `${f.a} ${this.state.shownSince(id)}`).filter((k) => !this.heardHas.has(k))
        if (theirs.length && this.heardHas.size < 1000) { for (const k of theirs) this.heardHas.add(k); this.ask(true) }
        // (the answer goes to everybody: no need to ask the same)
        else if (poor.length && poor.every((id) => want.has(id)) && Date.now() - this.askedAt > ASK_AGAIN_MS) { this.askedAt = Date.now(); this.asks = Math.max(this.asks, 1); this.askedFor = new Set(poor.map((id) => this.state.shownSince(id))); this.askLater(ASK_AGAIN_MS) }
        break
      }
      case 'want': if (copyCanWrite(collabOf(this.store.doc))) this.give(f.list); break
      case 'give': this.receive(f.list); break
      case 'p':
        this.notePresence(f.a, f.p, f.kp)
        break
      case 'snap':
        this.applySnapshot(f.doc, f.state)
        this.sayOwn()
        this.sent(f)
        if (!this.held && this.state.lacking.length) this.ask()
        if (!this.held) this.want()
        break
      case 'bye': {
        // behind the beats that came before it and are still being checked
        const who = f.a
        void this.proofs.queue(who, () => { this.proofs.drop(who); this.peersMap.delete(who); this.emitPeers() })
        break
      }
    }
  }

  applyRemote(ops: Op[]) {
    this.versionBy(ops)
    // (what this window has had is replayed by the room: it is no news)
    const news = ops.filter((o) => !this.known.has(keyOf(o)))
    this.remember(ops)
    if (this.clash.heard(news)) this.clashLater()
    if (this.held) { this.held.tail.push(...ops); return }
    this.begin()
    this.applying = true
    try {
      const res = this.state.apply(this.store.doc, ops), back = this.giveBack()
      // (cells of spreadsheets and nothing else: what does not hang on them need not be worked out again)
      if (back || res.changed) { this.keepOne(); this.afterRemoteChange(!back && !res.more && (!res.structure || ops.every((o) => o.op === 'cvz'))) }
    } finally {
      this.applying = false
    }
    if (this.state.gappedActors.length || this.state.lacking.length) this.ask()
    this.want()
  }

  /** Edits about something this person had put back already when they were made: made again (`DashSync.returned`). */
  private giveBack(): boolean {
    if (!copyCanWrite(collabOf(this.store.doc))) return false
    const ops = [...this.state.returned(this.store.doc), ...this.state.followed(this.store.doc, this.log)]
    if (ops.length) { this.remember(ops); this.broadcast({ t: 'ops', a: this.actor, ops }) }
    return ops.length > 0
  }

  /** The last sheet, deleted by two people together, stays: who may write says so to the others. */
  private keepOne() {
    // (not while one that is there is asked for: the one that is shown until then is deleted)
    if (!copyCanWrite(collabOf(this.store.doc)) || this.state.lacking.length) return
    const ops = this.state.rescue(this.store.doc)
    if (ops.length) { this.remember(ops); this.broadcast({ t: 'ops', a: this.actor, ops }) }
  }

  /**
   * Remote ops are applied SURGICALLY and then the store's own events are
   * re-emitted, so the grid repaints through the path it already has. They are
   * deliberately NOT routed through `store.commit`: a collaborator's edit is
   * not an entry in your undo history.
   */
  private afterRemoteChange(cells = false, own = false) {
    // `store.changedRemotely()` is the public verb for exactly this: stamp
    // modified, invalidate everything, emit what an edit emits — without
    // touching the undo stack, because a collaborator's change is not an entry
    // in your history. This used to reach through `unknown` for the PRIVATE
    // `emit`, which works right up until the event names change.
    const store = this.store as Store & { changedRemotely?: (t?: unknown, cells?: boolean, others?: boolean) => void }
    if (typeof store.changedRemotely === 'function') {
      const n = this.peersMap.get(this.from)?.name
      this.store.whose = n && n !== 'Guest' ? n : ''
      store.changedRemotely(undefined, cells, !own)
      return
    }
    const legacy = this.store as unknown as {
      doc: DashDoc; lastTouched: unknown; emit?: (ev: string) => void
    }
    legacy.doc.modified = new Date().toISOString()
    legacy.lastTouched = { all: true }
    legacy.emit?.('doc')
    legacy.emit?.('view')
  }

  // --- presence -------------------------------------------------------------

  private presence(): PresenceInfo {
    // what was typed, and nothing else: an edit that puts a version back says this name (`ver`), and so it is in the file
    const name = typedName() || 'Guest'
    // key-bound identity (v2): which key this copy signs with + its capability
    const c = collabOf(this.store.doc)
    let pub: string | undefined
    let role: 'owner' | 'editor' | 'viewer' | undefined
    if (c) {
      // a copy that cannot write is a Viewer whatever keys it carries — an
      // audience copy holds an owner-signed invite, and was called an Editor
      if (!copyCanWrite(c)) role = 'viewer'
      else if (c.v === 2 && c.ownerPriv) { role = 'owner'; pub = c.owner }
      else if (c.v === 2 && c.invite) {
        role = 'editor'
        pub = lsJson<{ pub?: string } | null>(`bento-member-${this.store.doc.docId}`, null)?.pub
      } else if (c.writerPriv) { role = 'editor'; pub = c.writerPub }
    }
    return {
      name,
      color: actorColor(this.actor),
      sheet: this.sheet,
      ...(pub ? { pub } : {}),
      ...(role ? { role } : {}),
      ...(this.selNow ? { sel: this.selNow } : {}),
    }
  }

  /** the grid calls this when the visible sheet changes */
  setSheet(id: string) {
    if (this.sheet === id) return
    this.sheet = id
    // a selection is a position ON a sheet; it does not travel to the next one
    this.selNow = null
    this.pushPresence()
  }

  /**
   * The grid calls this whenever the selection may have moved. Deduped (the
   * grid announces on every document change too, and a repaint is not a move)
   * and throttled, so a drag across a sheet is a handful of frames.
   */
  setSelection(sheet: string, sel: PresenceSel | null) {
    if (sheet !== this.sheet) { this.sheet = sheet; this.selNow = sel; this.pushPresence(); return }
    if (sameSel(sel, this.selNow)) return
    this.selNow = sel
    this.pushSel()
  }

  /**
   * Say where this person is, with a proof that this copy holds the key its
   * presence names. Signing takes a moment: what is sent is how it stands once
   * the signature is made, so a hand that moves on meanwhile makes one frame,
   * not a queue of them. A copy with nothing to prove says it at once.
   */
  private pushPresence() {
    if (!this.proofSigner()) { this.send({ t: 'p', a: this.actor, p: this.presence() }); return }
    this.presDue = true
    if (!this.presBusy) void this.sayPresence()
  }
  private presDue = false
  private presBusy = false
  /** the last proof's timestamp; strictly increasing, whatever the clock does */
  private lastProofT = 0
  private signKeys = new Map<string, Promise<CryptoKey | null>>()

  private async sayPresence() {
    this.presBusy = true
    try {
      while (this.presDue) {
        this.presDue = false
        const a = this.actor, s = this.proofSigner(), room = roomIdOf(collabOf(this.store.doc)?.room)
        let kp: KeyProof | undefined
        if (s && room) {
          try {
            let key = this.signKeys.get(s.priv)
            if (!key) this.signKeys.set(s.priv, key = importSignKey(s.priv).catch(() => null))
            const k = await key
            if (k) kp = await signProof(k, room, a, s.pub, this.lastProofT = Math.max(Date.now(), this.lastProofT + 1))
          } catch { /* unsigned: still presence, only not proven */ }
        }
        // another workbook or other keys came meanwhile: that one speaks for itself
        if (a !== this.actor || room !== roomIdOf(collabOf(this.store.doc)?.room)) { this.presDue = true; continue }
        const p = this.presence()
        this.send({ t: 'p', a, p, ...(kp && p.pub === s!.pub ? { kp } : {}) })
      }
    } finally { this.presBusy = false }
  }

  /** The key this copy can prove, when its presence names one. */
  private proofSigner(): { pub: string; priv: string } | null {
    const c = collabOf(this.store.doc)
    if (!c || !copyCanWrite(c)) return null
    if (c.v === 2 && c.owner && c.ownerPriv) return { pub: c.owner, priv: c.ownerPriv }
    if (c.v === 2 && c.invite) {
      const m = lsJson<{ pub?: string; priv?: string } | null>(`bento-member-${this.store.doc.docId}`, null)
      return m?.pub && m.priv ? { pub: m.pub, priv: m.priv } : null
    }
    return c.writerPub && c.writerPriv ? { pub: c.writerPub, priv: c.writerPriv } : null
  }

  // --- whose key it is (kernel/src/sync/keyproof.ts) --------------------------

  private proofs = new KeyProofs()

  /** A beat: judged for its key proof, then recorded, in the order they came. */
  private notePresence(actor: string, p: unknown, kp: unknown) {
    const proofs = this.proofs, pub = p && typeof p === 'object' ? (p as { pub?: unknown }).pub : undefined
    void proofs.accept(actor, roomIdOf(collabOf(this.store.doc)?.room), pub, kp, () => { if (proofs === this.proofs) this.touchPeer(actor, p) })
  }

  /**
   * Has `actor` proven, in this session, that it holds the key `pub`? Only
   * while it is here, its last beat named `pub` with a valid, fresh proof, and
   * no removal of `pub` was seen. What a beat says alone never makes it true.
   */
  keyProven(actor: string, pub: string): boolean {
    return this.peersMap.has(actor) && this.proofs.proven(actor, pub)
  }

  /** `pub` was removed (the relay says so, or this copy did it). */
  noteRevoked(pub: string) {
    this.proofs.revoke(pub)
    this.emitPeers()
  }

  /**
   * EVERY FIELD IS CHECKED HERE, once, before anything can draw it: a peer is
   * untrusted input (presence.ts `cleanPresence`). Only the cleaned fields are
   * kept — an unknown field a newer peer sends is not ours to carry.
   */
  private touchPeer(actor: string, raw: unknown) {
    const p = cleanPresence(actor, raw)
    if (!p) return
    if (!p.name) p.name = 'Guest'
    this.peersMap.set(actor, { ...p, actor, at: Date.now() })
    this.emitPeers()
  }

  private sweepPeers() {
    const cut = Date.now() - PEER_TTL_MS
    let changed = false
    for (const [a, p] of this.peersMap) {
      if (p.at < cut) {
        this.peersMap.delete(a)
        this.proofs.drop(a)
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
    this.peerListeners.forEach((fn) => fn())
  }

  // --- relay refusals -------------------------------------------------------

  onNotice(fn: (n: SyncNotice) => void): () => void {
    this.noticeListeners.add(fn)
    return () => this.noticeListeners.delete(fn)
  }

  private toldFull = false
  private emitNotice(n: SyncNotice) {
    this.noticeListeners.forEach((fn) => fn(n))
  }

  /**
   * The relay refused a frame. `ops`: these can never be delivered (one edit
   * past what a room can hold). This document keeps the change and the others
   * never see it.
   *
   * It leaves the log, but not a HOLE. Peers apply a copy's edits in unbroken
   * order and hold back everything past a missing one, so a hole also stopped
   * every LATER edit, with nothing said about those. A stand-in with the same
   * number takes its place: a write no copy lets into its document (crdt.ts
   * `isLocalOnlyDocKey`). The kernel does the same (its `refused`).
   *
   * Without `ops` nothing is given up; the transport tries again.
   */
  refused(code: RefusalCode, ops: Op[] | null) {
    const doomed = ops ?? []
    if (doomed.length) {
      const keys = new Set(doomed.map(keyOf))
      const standIns: Op[] = []
      this.log = this.log.map((o) => {
        if (!keys.has(keyOf(o))) return o
        const s: Op = { a: o.a, s: o.s, l: o.l, op: 'set', k: 'modified' }
        standIns.push(s)
        return s
      })
      this.state.origin = undefined // this copy shows what no edit will tell the others
      if (standIns.length) this.send({ t: 'ops', a: this.actor, ops: standIns })
    } else {
      // the same refusal of a kept edit, over and over: said once in a while
      const now = Date.now(), last = this.toldAt.get(code)
      if (last !== undefined && now - last < TELL_AGAIN_MS) return
      this.toldAt.set(code, now)
    }
    this.emitNotice({ code, permanent: doomed.length > 0, ops: doomed.length })
  }
  private toldAt = new Map<RefusalCode, number>()

  // --- snapshots (online catch-up + file-fork merge) ------------------------

  /**
   * THE snapshot builder: the relay upload (online.ts getSnapshot) and the fork
   * snap frame (shipSnapshot) both take theirs from here and nowhere else.
   *
   * A snapshot is readable by EVERY room-key holder, readers included, but the
   * live doc carries this device's whole collab block (owner / writer private
   * keys, invite material). So every never-synced top-level field leaves the
   * snapshot, unconditionally. mergeSnapshot reads only `sheets`, sheet/row
   * nodes and the doc keys that have a register (title and the measures /
   * names / assets / blobs maps), so a receiver loses nothing. Their doc-level
   * registers are dropped too, so a stripped value can never read as a delete.
   */
  snapshot(): { doc: DashDoc; state: SyncStateJSON } {
    this.begin()
    // LOCAL_ONLY_DOC_KEYS is also the receive filter (crdt.ts), so send and receive match
    const doc = JSON.parse(JSON.stringify(withUsedWords(this.store.doc))) as Record<string, unknown>
    for (const k of LOCAL_ONLY_DOC_KEYS) delete doc[k]
    const state = JSON.parse(JSON.stringify(this.state.toJSON())) as SyncStateJSON
    const docRegs = (state.regs as Record<string, Record<string, unknown>> | undefined)?.[DOC_NODE]
    if (docRegs)
      for (const key of Object.keys(docRegs))
        if (LOCAL_ONLY_DOC_KEYS.has(key.split('.')[0])) delete docRegs[key]
    return { doc: doc as unknown as DashDoc, state: { ...state, ...this.sinceStopped } }
  }

  /** `replay`: this is the room's own snapshot, and what followed it comes next. */
  applySnapshot(rdoc: DashDoc, rstate: SyncStateJSON, replay = false) {
    if (!rstate || rstate.v !== SYNC_V) { if (Number.isSafeInteger(rstate?.v) && rstate.v < SYNC_V) this.olderRoom(rstate.vv); return } // pre-v1 / foreign room snapshot
    this.begin()
    if (replay) { this.held = { doc: rdoc, state: rstate, tail: [] }; return }
    this.take(rdoc, rstate, [])
  }

  /**
   * Another copy's document and state, and the edits that came after them.
   *
   * TWO COPIES THAT BEGAN FROM THE SAME DOCUMENT are each that document and a set
   * of edits. So theirs, with the edits of ours they lack made again on top, is
   * exactly what everybody else will hold. That needs those edits: ours are in the
   * log until the room has them, and the file keeps what was not delivered.
   *
   * Otherwise (an older file with no state; a room that expired) the two are
   * merged register by register, as before.
   */
  private take(rdoc: DashDoc, rstate: SyncStateJSON, tail: Op[]) {
    const state = readState(rstate), there = this.state.typedThere(this.store.doc), stood = state?.had ? this.clash.stood(state.had) : []
    const version = state?.ver && !this.state.vv[state.ver[0].split(':')[0]] ? state.ver : undefined
    this.applying = true
    try {
      if (!state || !isBook(rdoc, state)) { this.applyTail(tail); return } // not one: nothing in it can be believed
      if (this.state.origin && state.o === this.state.origin) {
        const news = Object.entries(state.vv).some(([a, s]) => s > (this.state.vv[a] ?? 0))
        if (!news && !this.state.lacking.length) { this.applyTail(tail); return }
        // (when it has not got all of a sheet that is here, theirs in place of ours would lose what only ours has)
        if (!this.onlyInState(state.vv) && !this.state.holdsMore(rdoc, state)) {
          const r = this.rebuilt(rdoc, state)
          if (r) { this.become(r); return }
        }
      }
      // All of it or nothing (docs/dash-collab.md §6.9b): what fails halfway leaves this as it was.
      const was = JSON.stringify({ doc: this.store.doc, state: this.state.toJSON(true) }), logged = this.log
      let mine: Sheet[], res: { changed: boolean }
      try {
        mine = this.setAside(rdoc, state)
        res = this.state.mergeSnapshot(this.store.doc, rdoc, state)
      } catch (err) {
        console.warn('[bento-sync] a snapshot could not be merged, and was left out:', String((err as Error)?.message ?? err))
        const back = JSON.parse(was) as { doc: DashDoc; state: SyncStateJSON }, old = DashSync.fromJSON(this.actor, back.state)
        old.adopt(back.doc)
        this.log = logged
        this.become({ doc: back.doc, state: old })
        this.applyTail(tail)
        return
      }
      if (res.changed || mine.length) { this.keepOne(); this.afterRemoteChange() }
      if (mine.length) queueMicrotask(() => this.putAside(mine))
      this.applyTail(tail)
      // Began from another version of the file, and the same as the room now: from
      // here on it began where the room did, and can come back as above.
      if (state.o && !this.tainted && state.o !== this.state.origin) {
        const r = this.rebuilt(rdoc, state)
        if (r && sameContent(r.doc, this.store.doc)) { r.state.succeed(this.state, this.store.doc, this.state.leaving(r.state, r.doc), this.state.answers(r.state)); this.state = r.state }
      }
    } finally {
      if (this.giveBack()) this.afterRemoteChange()
      this.applying = false
      // (a state brings a delete without the edit that made it)
      if (state) { this.state.typedGone(this.store.doc, there, state.vv); if (this.clash.fell(stood) || this.clash.state(state.vv)) this.clashLater(); if (version) this.versionSaid(...version) }
    }
  }

  /**
   * Two copies of a spreadsheet with no common start (`DashSync.unrelated`) are not merged:
   * this one's becomes a second tab, and what it wrote on the first goes nowhere.
   */
  private setAside(rdoc: DashDoc, rstate: SyncStateJSON): Sheet[] {
    const doc = this.store.doc, out: Sheet[] = []
    for (const id of this.state.unrelated(doc, rdoc, rstate)) {
      // (each keeps its number, or everybody would wait for it: `modified` no copy writes)
      const about = (o: Op): boolean => { const { sh, n } = o as { sh?: unknown; n?: unknown }; return sh === id || (typeof n === 'string' && n.split('\u001f')[1] === id) }
      this.log = this.log.map((o) => (about(o) ? { a: o.a, s: o.s, l: o.l, op: 'set', k: 'modified' } : o))
      const i = doc.sheets.findIndex((s) => s.id === id)
      out.push(JSON.parse(JSON.stringify(doc.sheets[i])) as Sheet)
      doc.sheets.splice(i, 1)
      this.state.forget(id)
    }
    return out
  }
  private putAside(mine: Sheet[]) {
    const names = new Set(this.store.doc.sheets.map((s) => s.name.toLowerCase())), said: string[] = []
    for (const s of mine) {
      let name = s.name
      for (let n = 2; names.has(name.toLowerCase()); n++) name = `${s.name} (${n})`
      names.add(name.toLowerCase())
      const { lines: _l, ...rest } = s as CanvasSheet
      this.store.commit({ op: 'setSheet', id: `${s.id}-${this.actor}`, sheet: { ...rest, id: `${s.id}-${this.actor}`, name } as Sheet })
      said.push(name)
    }
    this.onApart?.(said)
  }
  /** this copy's version of these sheets could not be merged, and is a tab of its own */
  onApart?: (names: string[]) => void

  /** A copy that came without its state has the edits that nobody else had (`stampInto`) in its log and its text, and not in what it knows: beside the room's
   *  version they are made here as they are made everywhere, or what this person had deleted would be back for them alone. */
  private sayOwn() {
    if (!this.state.poor || !this.log.length) return
    this.applying = true
    try { if (this.state.apply(this.store.doc, JSON.parse(JSON.stringify(this.log)) as Op[]).changed) this.afterRemoteChange() } finally { this.applying = false }
  }
  private applyTail(tail: Op[]) {
    if (tail.length && this.state.apply(this.store.doc, tail).changed) this.afterRemoteChange()
  }

  private rebuilt(rdoc: DashDoc, state: SyncStateJSON): { doc: DashDoc; state: DashSync } | null {
    try {
      const { doc, state: st } = JSON.parse(JSON.stringify({ doc: rdoc, state })) as { doc: DashDoc; state: SyncStateJSON }
      return DashSync.replay(this.actor, doc, st, this.log)
    } catch (err) {
      console.warn('[bento-sync] could not rebuild from the room’s snapshot; merging it instead', err)
      return null
    }
  }

  /** Show the rebuilt document in place of this one, and keep what is this copy's own. */
  private become(r: { doc: DashDoc; state: DashSync }) {
    const doc = this.store.doc as unknown as Record<string, unknown>, next = r.doc as unknown as Record<string, unknown>, kept = this.state.leaving(r.state, r.doc), known = this.state.answers(r.state)
    for (const k of Object.keys(doc)) if (!LOCAL_ONLY_DOC_KEYS.has(k) && !(k in next)) delete doc[k]
    for (const k of Object.keys(next)) if (!LOCAL_ONLY_DOC_KEYS.has(k)) doc[k] = next[k]
    r.state.lamport = Math.max(r.state.lamport, this.state.lamport)
    r.state.succeed(this.state, this.store.doc, kept, known)
    const was = this.state
    this.state = r.state
    // the editor, the selection and what is copied go with their rows, as for any insert
    for (const s of this.store.doc.sheets) if (s.kind === 'canvas') for (const axis of ['row', 'col'] as const) {
      for (const m of was.lines.of(s.id, axis).stepsTo(r.state.lines.of(s.id, axis))) r.state.onLines?.({ sheet: s.id, axis, ...m }, false)
    }
    for (const s of this.store.doc.sheets) if (s.kind === 'canvas') r.state.saySeats(s.id, was.lines)
    this.afterRemoteChange()
  }

  /** re-announce (an online transport connected or reconnected) */
  hello() {
    this.broadcast({ t: 'hello', a: this.actor, vv: this.state.vv, p: this.presence() })
    this.proveAfterHello()
  }
  /** A hello goes at once, as it asks for what is missing, and so it is not signed: a beat with the proof follows. */
  private proveAfterHello() { if (this.proofSigner()) this.pushPresence() }

  private replaying = false
  private replayHas: Record<string, number> = {}

  /** The connection is open, and the room is about to be replayed. */
  announce() {
    this.replaying = true
    this.replayHas = {}
    this.replayed.clear()
    this.pushPresence()
  }

  /**
   * Relay replay finished. `seen` holds the (actor,seq) pairs it carried;
   * anything in our log the relay is not known to hold gets (re)sent for
   * persistence — covering ops minted before the transport connected, and those a
   * saved copy never delivered. Then the greeting: before the replay it told
   * everyone we lacked everything, and they all sent it.
   *
   * `whole`: the replay was of everything the room holds (the first of a
   * connection, or a room that had expired). Returns whether a fresh server
   * snapshot should be uploaded: this copy knows edits the room has lost, and
   * only its state still tells of them.
   */
  onRelayReady(seen: Set<string>, whole = false): boolean {
    this.wasLive = true
    const held = this.held
    this.held = null
    if (whole) { this.stored.clear(); this.roomHas = {} }
    for (const k of seen) this.stored.add(k)
    this.replaying = false
    for (const [a, s] of Object.entries(this.replayHas)) this.roomHas[a] = Math.max(this.roomHas[a] ?? 0, s)
    if (held) {
      for (const [a, s] of Object.entries(held.state.vv ?? {})) if (typeof s === 'number') this.roomHas[a] = Math.max(this.roomHas[a] ?? 0, s)
      this.take(held.doc, held.state, held.tail)
    }
    this.sayOwn()
    const missing = this.log.filter((o) => !this.isStored(o))
    if (missing.length) this.send({ t: 'ops', a: this.actor, ops: missing })
    this.hello()
    if (this.state.lacking.length) this.ask()
    this.want(true)
    this.onJoined?.()
    const owed = whole && this.onlyInState(this.roomHas)
    if (owed) this.shipSnapshot(this.transports.filter((t) => t.kind !== 'local'), true)
    // (edits of a sheet that is deleted now: with a new snapshot they leave the room)
    const old = this.replayed.size > 0 && copyCanWrite(collabOf(this.store.doc)) && [...this.replayed].some((id) => this.state.hidden(id))
    this.replayed.clear()
    return owed || old
  }

  /** New keys, new room: it holds nothing yet. */
  forgetRoom() {
    this.stored.clear()
    this.roomHas = {}
    this.proofs = new KeyProofs() // who was removed there is not removed here
  }

  /**
   * Put the sync state into the copy of the document that is about to be WRITTEN,
   * so that copies edited apart come together when they are next live. `doc` is that
   * copy, taken from the open workbook in the same moment. Every path that writes a
   * file comes here (saving.ts): one that did not would write a different file.
   *
   * WHAT WAS ON A DELETED SHEET IS IN NO FILE (`DashSync.toJSON`).
   *
   * ONLY A WORKBOOK THAT IS SHARED, OR WAS. One that nobody shared carries none, nor does a copy that cannot write.
   * One whose sharing was stopped carries the state, brought up to date, and no edits: an edit has the text that was
   * typed and removed again, a state has not. Live again, the state is sent (`onlyInState`): what was typed meanwhile
   * reached nobody once the file had been closed.
   *
   * It is a state, a hash of the content it describes (origin.ts), and the edits
   * the relay does not have. `edits: false` leaves those out, for a copy that is
   * for somebody else: this window delivers them.
   *
   * Past the budget only the clock is put in, and the edits that nobody else has, whatever their size; the copy comes back
   * as one with no state does, and says those edits. A workbook that will not open is a worse outcome.
   */
  stampInto(doc: DashDoc, { edits = true, budget = SYNC_STAMP_BUDGET } = {}) {
    // (in every file, shared or not: the text of a total cut short does not say what it was)
    delete doc.refs
    stampFits(doc)
    const c = collabOf(doc), refs = this.state.refs(this.store.doc)
    if (refs) doc.refs = JSON.parse(JSON.stringify(refs))
    if (!c) return
    delete c.sync
    const stopped = c.on === false
    if ((stopped && !this.onceShared) || !copyCanWrite(c)) return
    const h = contentHash(doc)
    // no edits in it, and no text: only how far the clock had got, so that what is done
    // from this file counts as later than what is in it
    const bare = { v: SYNC_V, lamport: this.state.lamport, vv: {}, regs: {}, pos: {}, births: {}, tombs: {}, rpos: {}, rnamed: {}, base: {}, stash: {}, cut: 1 as const, o: h, h } satisfies SavedSync
    this.begin()
    const unsent = edits && !stopped ? this.log.filter((o) => !this.isStored(o)) : []
    // (a sheet deleted since: that it was is said, and not what had been written on it. The numbers stay, the others count them.)
    const gone = new Set(unsent.map(sheetOf).filter((id): id is string => id !== undefined && this.state.hidden(id)))
    const said = (o: Op): Op => {
      if (!gone.has(sheetOf(o) ?? '') || ['und', 'lin', 'hid', 'rdel'].includes(o.op) || ((o.op === 'del' || o.op === 'ord') && o.n[0] === 's')) return o // (a column's id may be made from its name)
      if (o.op === 'lst') { const { vals: _, ...rest } = o; return rest } // (which rows and columns there were is no content, and later edits count on it)
      // (who shows it again asks for what it was. Of an undo it says what it took back: somebody may bring that back with the dataset, and nobody else has heard)
      const un = takesBack(o)
      return { a: o.a, s: o.s, l: o.l, op: 'set', k: 'modified', of: sheetOf(o), ...(un.length ? { un } : {}) }
    }
    const log = (gone.size ? unsent.map(said) : unsent).map((o) => this.state.unnamed(o))
    const alone = (): SavedSync => JSON.parse(JSON.stringify({ ...bare, ...(log.length ? { log } : {}) })) as SavedSync
    // (an earlier version was put back here: what is known is not about this content, and what was written until then was put away with it, and has only its number, for
    // which the others wait. What was typed after it nobody else has, and it is said all the same)
    if (this.tainted) {
      const old = (o: Op): boolean => this.putAway.has(`${o.a}:${o.s}`)
      if (log.every(old)) { c.sync = bare; return }
      for (const [i, o] of log.entries()) if (old(o)) log[i] = { a: o.a, s: o.s, l: o.l, op: 'set', k: 'modified' }
      c.sync = alone(); return
    }
    const state = this.state.toJSON(false, false)
    const whole: SavedSync = { ...foldRows(state), ...(stopped ? this.sinceStopped : {}), ...(edits ? this.state.mineOut() : {}), h, ...(log.length ? { log } : {}) }
    const text = JSON.stringify(whole)
    if (text.length > budget) {
      if (!this.toldFull) { this.toldFull = true; queueMicrotask(() => this.emitNotice({ code: 'file-full', permanent: true, ops: 0 })) }
      console.warn(`[bento-sync] sync state is ${(text.length / 1024 / 1024).toFixed(1)} MB — not put into the file`)
      // (but for the edits that nobody else has: without them this person saw what they had typed, and the others never did)
      c.sync = alone()
      return
    }
    c.sync = JSON.parse(text) as SavedSync
  }

  // --- plumbing -------------------------------------------------------------

  private inRoom(): boolean { return this.transports.some((x) => x.kind === 'online') }
  private send(frame: Frame) {
    const stamped = { ...frame, pv: SYNC_V, ...(frame.t === 'ops' && !this.inRoom() ? { alone: true as const } : {}) }
    for (const tr of this.transports) tr.send(stamped)
  }

  private broadcast(frame: Frame) {
    this.send(frame)
  }
}

/**
 * How much sync state may ride inside the file. The whole columnar encoding
 * exists to keep a workbook small (4.8 bytes/cell); a sync blob that dwarfs it
 * would make the format pay for a feature the file does not need to open.
 */
export const SYNC_STAMP_BUDGET = 16 * 1024 * 1024
