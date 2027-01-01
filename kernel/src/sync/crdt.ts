// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento-sync M0 — the CRDT engine. Pure data, no DOM, no imports beyond the
// model types: the same file runs in the browser session layer and in the
// node convergence rig (scripts/test-sync.ts, node --experimental-strip-types).
//
// Design: docs/collab-design.md. Summary of the algebra:
//   - identity: slides key by their id; ELEMENTS key by the composite
//     `slideId U+001F elementId` (elKey) — the same element id on many
//     slides is the format's core morph idiom (data-flip-id pairing), so
//     each per-slide copy must be its own CRDT node. The doc format never
//     sees composite keys (element `id` stays the bare morph id); they
//     live in this layer's registers and on the wire. A cross-slide move
//     changes the key, so the differ emits del(old)+ins(new) — concurrent
//     moves of one element to two slides duplicate it (both users keep
//     their copy) instead of racing. `@doc` is the document's namespace.
//   - per-(node, key) LWW registers ordered by (lamport, actorId).
//   - order + parentage: one `pos` register per node (fractional base-62 key
//     + parent id) — arrays in the doc are always *materialized* pos-order.
//   - liveness: `births[id]` (stamped by ins) vs `tombs[id]` (stamped by del),
//     highest (l,a) wins. Delete beats concurrent edits; undo-of-delete is a
//     fresh ins carrying the full node, which resurrects by out-stamping the
//     tomb. A slide delete cascades to the elements the deleter saw (listed
//     in the op); concurrently inserted/moved-in elements survive in `limbo`
//     until re-parented.
//   - delivery: ops carry a per-actor contiguous sequence `s`; the version
//     vector is per-actor max-contiguous-seq, gaps are buffered in `gap`.
//   - text (M3): element.html upgrades to a token RGA on first concurrent
//     text edit ("seed" travels with the first txt op); plain `set html`
//     with a newer (l,a) resets the RGA (LWW compat with old clients).
//
// Convergence argument: every mutation is a join-semilattice merge (register
// max by (l,a), liveness max, RGA insert) applied under causal-enough
// delivery (per-actor FIFO via `s`, cross-actor buffering via `pending`).
// The rig replays random op interleavings across replicas and asserts
// identical materialized documents.

/**
 * The three shapes the engine touches, structurally.
 *
 * The kernel may not import an app's model (kernel/README.md, PLATFORM §9) —
 * and it does not need to. What the engine actually requires of a document is
 * this and nothing more: a container of parented nodes, each with an `id`,
 * under two keys named by the DocShape below. Every app's model satisfies it.
 */
import type { FieldClass, FieldsOfClass } from '../docfields.ts'
import { assetsInUse, dataSize, hasAsset } from './pictures.ts'

type BentoDoc = object
type Slide = { id: string }
type SlideElement = { id: string }

/**
 * THE unknown-key switch. A doc-level key absent from the local app's class map
 * (a field a NEWER build added) — when one arrives in an op or a snapshot, is it
 * applied (true: a newer build's content survives an older peer, and lands in
 * this replica's own file) or ignored (false: fail closed — an unknown field
 * never enters this replica's doc from the room)? Either way this replica never
 * EMITS an unknown key (diff is content-class only). One line, by design: the
 * ruling between the two goes here and nowhere else.
 */
const APPLY_UNKNOWN_DOC_KEYS = true

// ---------------------------------------------------------------------------
// document shape
// ---------------------------------------------------------------------------

/**
 * WHICH KEYS HOLD THE TWO CONTAINER LEVELS.
 *
 * The engine's algebra — composite node keys, fractional position keys,
 * per-(node,key) registers, the token RGA over `html` — has nothing to do with
 * slides. Only the two property names do: the doc key holding the parent array
 * (`slides`) and the parent key holding the child array (`elements`).
 * bento/spaces has the same two levels under different names (`pages`,
 * `blocks`), so naming them is the whole of what it takes for one engine to
 * serve both apps.
 *
 * BOUND AT MODULE LEVEL, NEVER SERIALIZED, NEVER ON THE WIRE. A room is
 * single-app by construction (the room id is minted per file), so no frame
 * ever has to say which shape it came from — and putting a shape tag in
 * SyncStateJSON would change the bytes of every bento/slides file already on
 * a disk. That constraint is not a style preference: scripts/test-sync-equiv.ts
 * asserts byte-identity against the engine as shipped, and a `state-key-order`
 * mutant exists precisely to prove the comparator notices.
 *
 * The WIRE VOCABULARY is deliberately not parameterized. Ops keep saying
 * `kind:'slide'|'element'` and carrying `sl`/`el` for every app: renaming them
 * per app buys prettier debug output and costs a second binding on the
 * highest-consequence bytes in the system.
 */
export interface DocShape {
  /** doc-level key holding the PARENT array: 'slides' | 'pages' */
  readonly parents: string
  /**
   * Parent-level key holding the CHILD array: 'elements' | 'blocks' — or
   * `null` for a FLAT document, one level deep.
   *
   * bento/type is flat: a block IS the paragraph, so there is nothing beneath
   * it. Rather than make such an app invent an empty child array on every
   * node, the engine treats a childless shape as having no element layer at
   * all — `C()` reads as empty and the differ therefore never mints an element
   * op. See the guard in `applyEffect` for the receiving side.
   */
  readonly children: string | null
  /**
   * The property carrying collaboratively-edited TEXT, which gets the token
   * RGA rather than a last-writer-wins register.
   *
   * Named rather than hard-coded because it is the one property whose merge
   * behaviour decides whether two people can type in the same paragraph at
   * once. It was `'html'` in both existing apps, so the default keeps every
   * shipped file byte-identical; an app whose text lives elsewhere says so.
   */
  readonly text: string
  /**
   * Doc-level keys the differ never syncs.
   *
   * MUST contain `parents`, which is why `shape()` below DERIVES it rather
   * than taking it: the container is synced structurally — per node, with its
   * own position key — so listing it as an ordinary doc property instead would
   * collapse the whole document into ONE last-writer-wins register, and every
   * concurrent edit would destroy every other. Deriving it means no caller can
   * get it wrong; when this becomes a constructor argument, that has to become
   * an assertion instead.
   */
  readonly skipDoc: ReadonlySet<string>
  /**
   * Doc-level keys that are MAPS, merged per key rather than as one value.
   *
   * `assets` and `blobs` were hard-coded for this, with the right reason
   * attached: two people adding different assets concurrently must both keep
   * theirs. Any id-keyed map wants the same treatment, and an app has no way
   * to ask for it while the names are baked in — bento/type's `footnotes` is
   * one (note id → note text), and as a whole-value register it loses a note
   * BODY while both references survive, leaving a marker pointing at nothing.
   */
  readonly maps: ReadonlySet<string>
  /**
   * The app's field-class map (docfields.ts), when the app has adopted one. With
   * it, the engine syncs doc-level keys by ALLOWLIST — the sender rule:
   *   - a peer EMITS only keys its own map classes 'content' (plus `maps`), on
   *     every path it mints: the op diff, its snapshot doc + state, and the
   *     stamped SyncStateJSON. An unknown key — from a newer file opened here,
   *     or applied from the wire — is never emitted by this peer.
   *   - a peer IGNORES any incoming key its map knows as non-content (identity,
   *     mode, capability, history) whatever the sender claims, and applies
   *     unknown keys per APPLY_UNKNOWN_DOC_KEYS.
   * Without it, behaviour is the shipped denylist (skipDoc only). skipDoc keys
   * are never emitted and never applied in either mode.
   */
  readonly classes?: Readonly<Record<string, FieldClass>>
  /**
   * HISTORY-class doc keys that nonetheless SYNC, as whole-value registers. The
   * allowlist decides sync by `classes`, but a field's copy class and its sync
   * decision can diverge: bento/type classes `comments` as history so reader and
   * export copies drop them (the #663 copy ruling), yet comments must still flow
   * between live collaborators. Naming such a key here emits and accepts it
   * though it is non-content — WITHOUT changing its wire shape, so a build that
   * binds a class map stays mixed-version-compatible with one that does not
   * (both see the same whole `#doc <key>` register).
   *
   * RESTRICTED to history-class keys, two ways: `shape()` throws at runtime if a
   * named key is not classed 'history' (or there is no class map), and the typed
   * `historySyncKeys` helper makes naming an identity / mode / capability /
   * unclassified key a compile error. So this can never become a path around the
   * floor: skipDoc is still checked FIRST in both gates, and an identity, mode or
   * capability key can never be listed here at all. For per-key id-maps use
   * `maps` instead (that one changes the wire shape).
   */
  readonly syncHistory: ReadonlySet<string>
}

/** Derived, never authored: the volatile set is the same for every app apart
 *  from the container name, so writing it out twice invites them to drift. */
export const shape = (
  parents: string,
  children: string | null,
  text = 'html',
  maps: readonly string[] = [],
  classes?: Readonly<Record<string, FieldClass>>,
  syncHistory: readonly string[] = [],
): DocShape => {
  // file-local, never synced — each replica keeps its own timeline. (When an app
  // passes `classes`, PR2 ALSO refuses any non-content / unknown doc key inbound
  // and emits only content keys — see DocShape.classes; skipDoc is the floor that
  // holds whether or not an app has adopted a class map.)
  // docId / readonly / template are identity and file modes: never synced, and —
  // because skipDoc is ALSO the receive filter (applySet, mergeSnapshot) — never
  // adopted from a peer either. A remote op can't rewrite a deck's identity,
  // lock or unlock it, or turn it into a template. `policy` is an encoding tag
  // like format/version: a loader that meets an unknown one FREEZES the document
  // read-only on open, so a peer must never be able to set it.
  const skipDoc = new Set([parents, 'modified', 'collab', 'format', 'version', 'policy', 'revisions', 'trail', 'docId', 'readonly', 'template'])
  // `assets` and `blobs` are per-key for every app and always have been —
  // unioned rather than defaulted so an app naming its own map cannot drop them.
  // syncHistory may name ONLY history-class keys — the runtime half of the
  // restriction (the typed helper is the compile half). A key not classed
  // 'history', or named with no class map at all, is refused here so it can
  // never widen what syncs beyond a history field an app chose to share.
  // BELT AND BRACES: also refuse a key that is in skipDoc. The class check
  // trusts the app's own map, and nothing pins collab/revisions to their class —
  // an app that MIS-classes a never-synced key as 'history' and names it here
  // would pass the class check, leaving only the gate ORDER (skipDoc first) to
  // protect it. Refusing skipDoc ∩ syncHistory at bind time makes a never-synced
  // field safe regardless of gate order: it can't be named at all.
  for (const k of syncHistory) {
    if (skipDoc.has(k)) {
      throw new Error(`DocShape.syncHistory names "${k}", which is in the never-synced set (skipDoc); a floor field can never be shared, whatever its class`)
    }
    if (!classes || classes[k] !== 'history') {
      throw new Error(`DocShape.syncHistory names "${k}", which is ${classes ? `classed ${classes[k] ?? 'nothing'}` : 'bound with no class map'}; only history-class keys may sync this way`)
    }
  }
  const out: DocShape = { parents, children, text, skipDoc, maps: new Set(['assets', 'blobs', ...maps]), syncHistory: new Set(syncHistory) }
  return classes ? { ...out, classes } : out
}

/** Build the `syncHistory` list for `shape()` with a COMPILE-TIME guarantee
 *  that every key is history-class in `classes`. `FieldsOfClass<M,'history'>` is
 *  the union of M's history keys, so naming an identity / mode / capability or
 *  unclassified key is a type error here — the compile half of the restriction
 *  that `shape()` also enforces at runtime. Usage:
 *    shape('body', null, 'text', ['footnotes'], TYPE_FIELDS,
 *          historySyncKeys(TYPE_FIELDS, ['comments'])) */
export function historySyncKeys<M extends Record<string, FieldClass>>(
  _classes: M, keys: readonly FieldsOfClass<M, 'history'>[],
): readonly string[] {
  return keys as readonly string[]
}

/** The parent array of a document, and the child array of a parent. Indexed
 *  access through the descriptor: `d['slides']` is the same lookup `d.slides`
 *  was, so these are byte-neutral by construction. */
const P = (S: DocShape, d: BentoDoc): Slide[] => (d as unknown as Record<string, Slide[]>)[S.parents]
/**
 * A parent's children — empty, and FROZEN, when the shape is flat.
 *
 * Frozen on purpose: every mutating call site is supposed to be unreachable
 * without an element layer, and a throw says so at once. Silently swallowing a
 * push is how a replica ends up quietly missing content.
 */
const NO_CHILDREN: SlideElement[] = Object.freeze([]) as unknown as SlideElement[]
const C = (S: DocShape, p: Slide): SlideElement[] =>
  S.children === null ? NO_CHILDREN : (p as unknown as Record<string, SlideElement[]>)[S.children]
/**
 * …and the write-back form for the child array.
 *
 * There is deliberately no `setP`. The engine mutates the PARENT array only in
 * place (push/splice/sort), never by assignment — worth knowing, because a
 * future edit that reassigns it would be replacing the array the caller's
 * document still points at.
 */
const setC = (S: DocShape, p: Slide, v: SlideElement[]): void => {
  if (S.children === null) return // a flat document has no child array to write
  ;(p as unknown as Record<string, SlideElement[]>)[S.children] = v
}

/**
 * Collaboration credentials, as they live in the file.
 *
 * PLATFORM-level, not app-level (§2): every Bento document carries `docId` and
 * may carry `collab`, and the relay, the invite chain and the fork-merge all
 * work purely in these terms. The shape is documented at length in
 * bento/slides' model.ts, which is where it was written, and in
 * docs/collab-design.md.
 */
export interface CollabCreds {
  room: string
  key: string
  /** false = this file does not join its room; absent (v0.8.0 files) = true */
  on?: boolean
  /** false from creation until someone shares the document, then gone. A file that
   *  is off WITHOUT it was shared once and stopped, or is from before 2026-12. */
  shared?: false
  sync?: SyncStateJSON
  /** where this file's own person wrote, stamps and hashes only (ownwords.ts): in no copy for anybody else */
  own?: unknown
  writerPub?: string
  writerPriv?: string
  role?: 'writer' | 'reader' | 'audience'
  v?: number
  owner?: string
  ownerPriv?: string
  invite?: { pub: string; priv: string; role: 'writer' | 'commenter' | 'audience'; exp?: number; sig: string }
}

/** A blob the document references but does not inline. */
export interface BlobRef { key: string; mime: string; size: number }

/**
 * The document, as the SESSION needs to see it.
 *
 * crdt.ts keeps `SyncDoc` deliberately opaque (`object`) because the ENGINE
 * genuinely does not care what is in a document — it is told the shape. The
 * session is a different layer and does care about a few fields, but only the
 * ones PLATFORM §2 guarantees EVERY Bento document has, so each app's own
 * document type already satisfies it structurally — no conversion, and no
 * index signature, which would have forced every app to declare one.
 */
export interface SyncDoc {
  docId: string
  collab?: CollabCreds
  assets?: Record<string, string>
  blobs?: Record<string, BlobRef>
  modified?: string
}

export const DOC_NODE = '@doc'

/**
 * Sync format version — stamped into SyncStateJSON (`v`) and every wire
 * frame (`pv`). v1 keyed elements by bare id, which collapsed the same id
 * appearing on multiple slides (the morph idiom); v2 state/ops are keyed
 * by composite element keys and are NOT interoperable, so v1 saved state
 * and v1 frames are discarded on sight.
 */
export const SYNC_V = 2

/**
 * Largest asset value that may travel INSIDE an op, in characters of its data
 * URI. Above this the session offloads the bytes to the relay's blob store and
 * syncs a `blobs.<key>` reference instead — a Durable Object storage value
 * caps near 2MB, so a big asset simply cannot be an op at any frame size.
 * Small assets stay inline: the round trip is not worth it for an icon.
 */
export const BLOB_INLINE_MAX = 64 * 1024

/** composite element node key: slide id + separator + element id. U+001F
 * never appears in model ids (uid() emits [a-z0-9-]; generators use ASCII). */
const SEP = '\u001f'

/**
 * Names that address an object's PROTOTYPE when used as a property key.
 * `obj['__proto__'] = v` doesn't add a field, it swaps the prototype, so a
 * remote op naming it made doc.readonly / doc.collab READ a peer's values
 * through inheritance until reload, past any name-based refusal list. Every
 * name off the wire is checked whole and per segment: dotted map keys, composite
 * element keys (SEP), and register keys (`node key`, space-separated).
 */
const PROTO_NAMES = new Set(['__proto__', 'constructor', 'prototype'])
const protoName = (s: unknown): boolean =>
  typeof s === 'string' && s.split(/[.\u001f ]/).some((p) => PROTO_NAMES.has(p))

/** Does any own KEY, at any depth of a wire value, carry a prototype name?
 *  Fails CLOSED: an object nested past the cap counts as unsafe rather than
 *  passing uninspected (no real op payload comes close to 64 levels). */
function hasProtoKey(x: unknown, depth = 0): boolean {
  if (x === null || typeof x !== 'object') return false
  if (depth > 64) return true
  if (Array.isArray(x)) {
    // Walk ELEMENTS, not index keys: an index is never a prototype name, and
    // running protoName per index cost ~85ms on a 100k-row snapshot.
    for (const el of x) if (hasProtoKey(el, depth + 1)) return true
    // NAMED own keys on an array (structured clone over BroadcastChannel keeps
    // them) are walked too, values included — but only when the array has any,
    // so a plain array stays a single pass.
    const keys = Object.keys(x)
    if (keys.length !== x.length)
      for (const k of keys) {
        if (/^(0|[1-9]\d*)$/.test(k)) continue
        if (protoName(k) || hasProtoKey((x as unknown as Record<string, unknown>)[k], depth + 1)) return true
      }
    return false
  }
  for (const k of Object.keys(x)) {
    if (protoName(k)) return true
    if (hasProtoKey((x as Record<string, unknown>)[k], depth + 1)) return true
  }
  return false
}

/** A remote op that names a prototype anywhere — in an identifier it addresses
 *  (k, el, sl, id, a cascade key) or as a key inside its payload. */
function protoOp(op: Op): boolean {
  const o = op as unknown as Partial<Record<'k' | 'el' | 'sl' | 'id', unknown>> & { cas?: unknown }
  if ([o.k, o.el, o.sl, o.id].some(protoName)) return true
  if (Array.isArray(o.cas) && o.cas.some(protoName)) return true
  return hasProtoKey(op)
}
export const elKey = (sl: string, el: string): string => sl + SEP + el

/** A node, or its text, that this copy has and its peers were never sent
 *  (session.refused): how large what was refused was, and whether that counted the
 *  node's children. */
export interface Lost { what: 'node' | 'text'; size: number; kids?: boolean }
/** `lost`, by node key: diff() sends one whole once it is smaller and fits, and takes it off the list. */
/** `places`: see diffText. */
interface DiffOpts { text?: boolean; places?: boolean; prev?: boolean; names?: (node: string, k: string, before: unknown, after: unknown) => string[] | undefined; /** a node I put back: its values that are said once more, with what they stand on (ownwords.ts `putBack`) */ back?: (node: string, item: Record<string, unknown>) => Array<{ k: string; on?: Reg; nm?: string[] }>; /** what is kept of a deleted page, as it was before I wrote in it */ parked?: ReadonlyArray<readonly [node: string, was: string]>; lost?: Map<string, Lost>; /** a node I delete, just before its letters go */ going?: (id: string) => void }

/** The most characters the relay takes in one frame (its MAX_FRAME). */
export const RELAY_FRAME = 1_900_000
/** Is this JSON past what one frame can carry? Encrypted, its UTF-8 bytes grow by a third. */
export function tooLargeForFrame(json: string): boolean {
  const most = ((RELAY_FRAME - 1000) * 3) / 4 // less the envelopes: ids, a signature
  if (json.length > most) return true
  return json.length * 3 > most && new TextEncoder().encode(json).length > most
}
/** An op no frame can carry is minted as several, each of about this many characters (diff). */
const OP_PART = 300_000
export const keySlide = (key: string): string => key.slice(0, key.indexOf(SEP))
export const keyEl = (key: string): string => key.slice(key.indexOf(SEP) + 1)

// Shape tests for what peers send. They look only at the incoming item, so
// every copy decides alike.
const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x)
const isStr = (x: unknown): x is string => typeof x === 'string'
/** Has this entry a place in its sender's sequence? If not, nothing is used up. */
export const isOp = (op: unknown): op is Op => isObj(op) && isStr(op.a) && Number.isSafeInteger(op.s) && (op.s as number) > 0
/** A clock value: any number from 0 to 2^53. Fractions and null stay accepted, as
 *  before: an older copy whose clock was changed sends them for its real edits. */
const isClock = (l: unknown): boolean => l === null || (Number.isFinite(l) && (l as number) >= 0 && (l as number) <= 2 ** 53)
const isStamp = (r: unknown): r is Reg => Array.isArray(r) && isClock(r[0]) && isStr(r[1])
/** A register as this engine keeps it. What it says it replaced must be older than itself, or that is left out. */
function soundReg(r: Reg): Reg {
  const p = r?.[2]
  if (p === undefined) return clone(r)
  if (!isStamp(p) || !newer(r[0], r[1], p)) return [r[0], r[1]]
  const nm = r[3]
  return Array.isArray(nm) && nm.length < 8 && nm.every(isStr) ? [r[0], r[1], [p[0], p[1]], [...nm]] : [r[0], r[1], [p[0], p[1]]]
}
const regOf = (o: SetOp): Reg => (o.pr === undefined ? [o.l, o.a] : soundReg([o.l, o.a, o.pr as [number, string], o.nm]))
/** Peers move our clock freely to 2^52 (142,000 years at 1,000 edits a second). Past it
 *  we follow a value within REACH, and anything further moves us only by STEP, so it
 *  cannot jump to 2^53 (+ 1 stops counting). A joiner can follow one jump, not many steps. */
/** A delete of something nobody has: it stands in for an edit whose number is needed and
 *  whose content is not. Every version takes it. */
export const STAND_IN = `undelivered${'\u001f'}undelivered`
/** Characters of waiting edits that a copy sends again when it stores: about one frame. */
const WAIT_SIZE = 1_000_000
/** An edit still without its place when the room's clock has moved this far is not sent
 *  again: about as many batches of typing, weeks of a team's work, and nobody had what it waits for. */
const WAIT_AGE = 500_000
const CLOCK_FREE = 2 ** 52, CLOCK_REACH = 2 ** 24, CLOCK_STEP = 2 ** 20
const strs = (x: unknown): boolean => x == null || (Array.isArray(x) && x.every(isStr))
/** Can `id` go into an element key? A missing or numeric one can: a file may hold those. */
const keyable = (e: unknown): boolean => isObj(e) && (e.id === null || typeof e.id !== 'object')
/** Is `key` a key of this kind, with `p` (if given) the parent it names? */
const keyOf = (kind: unknown, key: unknown, p?: unknown): key is string =>
  isStr(key) && (kind === 'slide' ? key !== DOC_NODE && !key.includes(SEP)
    : kind === 'element' && key.includes(SEP) && (p === undefined || p === keySlide(key)))
const pick = <T>(m: Record<string, T> | undefined, ok: (k: string, v: T) => boolean): Record<string, T> =>
  Object.fromEntries(Object.entries(m ?? {}).filter(([k, v]) => ok(k, v)))

/* eslint-disable no-console */
const dbg = (id: string, msg: string) => {
  const g = globalThis as unknown as { __dbgEl?: string; __dbgTag?: string }
  if (g.__dbgEl && g.__dbgEl === id) console.log(`      [dbg ${g.__dbgTag ?? ''} ${msg}]`)
}

// ---------------------------------------------------------------------------
// fractional order keys — base-62 midstrings, lexicographic, ASCII-sorted
// ---------------------------------------------------------------------------

const DIGITS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'
const D = (c: string) => DIGITS.indexOf(c)

/**
 * A key strictly between `a` and `b` ('' = unbounded on that side).
 * Classic midstring: walk digits; equal → copy; gap ≥ 2 → midpoint; adjacent
 * → keep low digit and continue against the open top. Never returns a key
 * ending in '0' (which would leave no room below it on extension).
 */
export function keyBetween(a: string, b: string): string {
  let out = ''
  for (let i = 0; ; i++) {
    const da = i < a.length ? D(a[i]) : 0
    const db = i < b.length ? D(b[i]) : 62
    if (da === db) {
      out += DIGITS[da]
      continue
    }
    if (db - da > 1) return out + DIGITS[Math.floor((da + db) / 2)]
    // adjacent digits: take the low one, then bisect a's tail against the top
    out += DIGITS[da]
    for (let j = i + 1; ; j++) {
      const ta = j < a.length ? D(a[j]) : 0
      if (62 - ta > 1) return out + DIGITS[Math.floor((ta + 62) / 2)]
      out += DIGITS[ta]
    }
  }
}

/** Deterministic evenly-spread key for index i of n (file adoption). */
export function spreadKey(i: number, n: number): string {
  let v = (i + 1) / (n + 1)
  let out = ''
  const need = Math.max(2, Math.ceil(Math.log(n + 2) / Math.log(62)) + 1)
  for (let k = 0; k < need; k++) {
    v *= 62
    const d = Math.min(61, Math.floor(v))
    out += DIGITS[d]
    v -= d
  }
  while (out.length > 1 && out.endsWith('0')) out = out.slice(0, -1)
  return out === '0' ? '1' : out
}

// ---------------------------------------------------------------------------
// ops
// ---------------------------------------------------------------------------

/** [lamport, actor], and on a value's register, where its writer said so, the stamp of what it stands on (SetOp.pr)
 *  and what its parts are called (SetOp.nm). Order looks at the first two only, and so does every engine before this one,
 *  which keeps and hands on the rest. */
export type Reg = [number, string, Stamp?, string[]?]
/** Lamport number and actor. */
export type Stamp = [number, string]

const newer = (l: number, a: string, r: Reg | undefined): boolean =>
  !r || l > r[0] || (l === r[0] && a > r[1])
const regNewer = (x: Reg, y: Reg | undefined): boolean => newer(x[0], x[1], y)

export interface OpBase {
  a: string // actor
  s: number // per-actor contiguous sequence (delivery/vv)
  l: number // lamport (conflict order)
}
export interface SetOp extends OpBase {
  op: 'set'
  /** node id: composite element key (elKey), slide id, or absent → @doc */
  el?: string
  sl?: string
  /** property key; doc-level supports dotted sub-keys 'assets.<k>' */
  k: string
  /** undefined/absent = delete the key */
  v?: unknown
  /** What the writer had here: the stamp of the newest value of somebody else's that this one stands on ([0, ''] for one never
   *  written). A run of one person's own writes says the same all along, so the last of them is enough. Whoever finds their
   *  own value replaced can tell a writer who had seen it from one who had not (ownwords.ts knewOf). It decides nothing here. */
  pr?: Reg
  /** What the parts of this value are called that have no name in it: a table's rows and columns (gridwords.ts). Only with `pr`,
   *  and kept beside it. */
  nm?: string[]
}
export interface InsOp extends OpBase {
  op: 'ins'
  kind: 'slide' | 'element'
  /** slide id, or composite element key (its slide part = `sl`) */
  id: string
  /** parent: slide id for elements, ignored for slides */
  sl?: string
  ord: string
  /** doc-shaped payload — element ids inside stay bare (the format never
   * sees composite keys) */
  node: Slide | SlideElement
}
export interface DelOp extends OpBase {
  op: 'del'
  kind: 'slide' | 'element'
  /** slide id, or composite element key */
  id: string
  /** slide delete: composite keys of the elements the deleter saw inside
   * (cascade tombstones) */
  cas?: string[]
}
export interface OrdOp extends OpBase {
  op: 'ord'
  kind: 'slide' | 'element'
  /** slide id, or composite element key */
  id: string
  ord: string
  /** elements: the parent slide (constant for a given key — moves across
   * slides change the key itself via del+ins) */
  sl?: string
}
/** M3 — text RGA delta for one element's html. */
export interface TxtOp extends OpBase {
  op: 'txt'
  /**
   * The node the text lives on: a composite element key, or a bare parent id
   * for an app whose text sits on the parent (bento/type's blocks). The field
   * keeps its name because it is on the wire in every shipped file.
   */
  el: string
  /** seed reference: (l,a) of the RGA base this delta applies to */
  sd: Reg
  /** present on the op that CREATES the seed: the base html it tokenized */
  base?: string
  /** deletions: token ids */
  del?: string[]
  /** insertions: after-anchor token id ('^' = start) + tokens */
  ins?: Array<{ at: string; toks: string[] }>
}
export type Op = SetOp | InsOp | DelOp | OrdOp | TxtOp

// ---------------------------------------------------------------------------
// sync state (per document, serializable)
// ---------------------------------------------------------------------------

interface PosEntry {
  p: string // parent node id (@doc for slides)
  o: string // fractional key
  r: Reg
}

export interface TxtTok {
  id: string
  t: string
  d?: 1
}
export interface TxtState {
  sd: Reg
  toks: TxtTok[]
  /** deletes that overtook their token's insert — resolved on arrival */
  pd?: string[]
}

export interface SyncStateJSON {
  /** sync format version (SYNC_V) — mismatched saved state is discarded */
  v: number
  lamport: number
  vv: Record<string, number>
  regs: Record<string, Reg>
  pos: Record<string, PosEntry>
  births: Record<string, Stamp>
  tombs: Record<string, Stamp>
  /**
   * Per-character token history for every text node — the structure that lets
   * two people type into one paragraph without either clobbering the other.
   *
   * OPTIONAL, and an app may choose not to stamp it. Measured: identical prose
   * costs ×0.2 of its own size when it arrives as one write (a paste, an
   * import, an agent) and ×25.8 when it is TYPED, because a typing run mints a
   * token per character and a deletion cannot remove one — a tombstone is how
   * "delete" is expressed to a replica that has not caught up yet, so the
   * history only ever grows. An emptied paragraph still carries everything ever
   * typed into it.
   *
   * EVERY shipping app stamps it — the default, via `stampInto` → `toJSON()`.
   * bento/slides and bento/spaces both do (spaces' `SyncSession` extends the
   * kernel one and does not override the stamp), and the differ runs with
   * `text: true` (session.ts). The `text: false` option below OMITS the history
   * and was meant for a future size optimisation — a space is typed prose, so
   * its token history would outweigh its own document many times over inside
   * the plaintext #bento-doc block. But NO shipping path uses it, only the sync
   * rigs, because it is NOT SAFE YET:
   *
   * ABSENT TOKEN HISTORY LOSES DATA ON A SNAPSHOT REUNION — and not only in the
   * same paragraph, the way this comment once claimed. A txt edit advances the
   * node's text GENERATION but NOT its `html` LWW register; a `text: false`
   * stamp drops the generation, so the only stamped carrier of that edit is
   * gone, and `mergeSnapshot` — the path a mailed-back copy reunites by — never
   * copies the edited value from the peer's document. Two offline forks that
   * edited DIFFERENT blocks lose one edit, silently (measured; convergence
   * still holds, which is exactly why it is silent — docs/DECISIONS.md
   * 2026-09-17). A LIVE op-replay session is unaffected: a `set`/`txt` op both
   * carries the value and stamps its register, so the loss is specific to a
   * lean stamp reunited by snapshot. `toJSON` therefore REFUSES `text: false`
   * without an explicit acknowledgement (see there). Making it safe — a stamped
   * carrier that survives dropping the generation — is a separate kernel change
   * gated on scripts/test-sync.
   *
   * Garbage-collecting the tombstones instead (what Yjs does by default) needs
   * to know every replica has seen the delete. A file that people mail to each
   * other has no closed set of peers and no moment at which that becomes true —
   * a copy can come back out of a mailbox a year later — so the causal cutoff
   * that makes GC safe never arrives here.
   */
  txt?: Record<string, TxtState>
  /** values set during a node's dead window — replayed on resurrection.
   * `r` is the register stamp the value belongs to: replay only while it
   * is still the current winner (a newer applied set invalidates it). */
  stash: Record<string, Record<string, { v?: unknown; r: Reg }>>
  /** live nodes whose winning parent is dead/absent (invisible but kept) */
  limbo: Record<string, SlideElement>
  /**
   * Of the numbers that `vv` covers, those whose edit is NOT in this state: it waited for a
   * box or a text that had not come. Numbers only, never what the edit said. A copy that has
   * such an edit sends it again, and it is taken then. Only there when there are any; versions
   * before 2026-12 ignore it, and go by `vv` alone, as ever.
   */
  lack?: Lack
}

/** edit numbers by actor */
export type Lack = Record<string, number[]>

export interface ApplyResult {
  /** anything changed at all */
  changed: boolean
  /** slide list / element structure changed (sidebar + canvas rebuild) */
  structure: boolean
}

const clone = <T>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)))

/**
 * The engine, shape-injected. Not exported as the app-facing name — see
 * `SyncState` below.
 */
export class SyncEngine {
  actor: string
  lamport = 0
  /** per-actor max contiguous sequence applied */
  vv: Record<string, number> = {}
  private seq = 0
  regs: Record<string, Reg> = {}
  pos: Record<string, PosEntry> = {}
  births: Record<string, Stamp> = {}
  tombs: Record<string, Stamp> = {}
  txt: Record<string, TxtState> = {}
  /** dead-window set values, replayed if the node resurrects */
  stash: Record<string, Record<string, { v?: unknown; r: Reg }>> = {}
  /** live nodes whose winning parent is dead/absent — data parked here */
  limbo: Record<string, SlideElement> = {}
  // Both are keyed by REMOTE strings (node ids, actor ids) and never serialized,
  // so they are null-prototype: `??=` on a key like "constructor" must find
  // nothing, not Object.prototype.constructor. Defence in depth behind the
  // intake guards (applyOne / applyEffect).
  /** ops targeting nodes we haven't seen yet, keyed by node id */
  private pending: Record<string, Op[]> = Object.create(null)
  /** numbers `vv` covers whose edit never reached this copy (a snapshot said so) */
  private lacks: Record<string, Set<number>> = Object.create(null)
  /** out-of-order ops per actor awaiting their gap to fill */
  private gap: Record<string, Op[]> = Object.create(null)

  /** The document shape. NO DEFAULT, deliberately: a default is how a spaces
   *  call site silently gets slides' shape and corrupts a room that then has
   *  no way to be repaired in the field. */
  readonly S: DocShape

  constructor(actor: string, shape: DocShape) {
    // A hand-built DocShape that omits `text` disables the token RGA SILENTLY:
    // every property comparison against `undefined` fails, so collaborative
    // text quietly degrades to last-writer-wins and two people typing in one
    // paragraph destroy each other's work. Measured — a literal missing this
    // field turned four passing checks red with no other symptom. Build shapes
    // with `shape()`; if you must hand-build one, this says so immediately.
    if (!shape.text) throw new Error('DocShape.text is required — build it with shape()')
    // Same reasoning for `maps`, which arrived later: a literal without it
    // does not degrade quietly, it throws deep inside the differ on the first
    // doc-property diff. Failing here names the actual cause.
    if (!shape.maps) throw new Error('DocShape.maps is required — build it with shape()')

    this.actor = actor
    this.S = shape
  }

  // --- the doc-level sender rule (see DocShape.classes) ----------------------

  /** May THIS peer emit doc-level key `k` (a top-level field, or a map's field
   *  name) on any path it mints? Content-class keys and per-key maps only; never
   *  a skipDoc key, a known non-content key, or an UNKNOWN key. */
  outboundDocKey(k: string): boolean {
    if (this.S.skipDoc.has(k)) return false // floor first — syncHistory can't reach it
    if (this.S.maps.has(k)) return true
    if (this.S.syncHistory.has(k)) return true // a history key the app chose to share
    return !this.S.classes || this.S.classes[k] === 'content'
  }

  /** Must THIS peer ignore an incoming value for doc-level key `k` (already
   *  resolved through docField)? Always for skipDoc — the never-synced set:
   *  capability, identity, file modes, history, volatile/encoding fields — so a
   *  remote peer or a local page on the channel can't replace the room keys,
   *  rewrite docId, or flip readonly/template in a victim's open deck (which the
   *  next save would write to the file). Also for a key an adopted class map
   *  knows as non-content; for an unknown key, per APPLY_UNKNOWN_DOC_KEYS. With
   *  no class map this is exactly the shipped skipDoc refusal. */
  private ignoreInboundDocKey(k: string): boolean {
    if (this.S.skipDoc.has(k)) return true // floor first — syncHistory can't reach it
    if (this.S.maps.has(k) || !this.S.classes) return false
    if (this.S.syncHistory.has(k)) return false // a history key the app chose to share
    const c = this.S.classes[k]
    if (c === undefined) return !APPLY_UNKNOWN_DOC_KEYS
    return c !== 'content'
  }

  /** The top-level field a doc-level register/op key addresses: `assets.x` →
   *  `assets` for a per-key map, else the key itself. */
  private docField(k: string): string {
    return this.mapKey(k)?.[0] ?? k
  }

  /** `regs` with every doc-level register this peer may not emit removed —
   *  the stamped / snapshot form of the state. Key order is preserved. */
  private outboundRegs(): Record<string, Reg> {
    const out: Record<string, Reg> = {}
    for (const [rk, r] of Object.entries(this.regs)) {
      if (rk.startsWith(`${DOC_NODE} `) && !this.outboundDocKey(this.docField(rk.slice(DOC_NODE.length + 1)))) continue
      out[rk] = r
    }
    return out
  }

  /** A shallow copy of `doc` holding only the top-level keys this peer may emit
   *  (plus the structural container), for a snapshot frame: the doc rides beside
   *  the state, so a value the state no longer carries must not travel either. */
  outboundDoc<T extends object>(doc: T): T {
    const src = doc as Record<string, unknown>
    const out: Record<string, unknown> = {}
    for (const k of Object.keys(src)) if (k === this.S.parents || this.outboundDocKey(k)) out[k] = src[k]
    return out as T
  }

  /** actors with buffered out-of-order ops → catch-up should be requested */
  get gappedActors(): string[] {
    return Object.keys(this.gap).filter((a) => this.gap[a].length)
  }

  /** what is missing, as text: it changes whenever a gap opens, grows, moves or closes */
  get gapKey(): string { return this.gappedActors.map((a) => `${a} ${this.vv[a] ?? 0} ${this.gap[a].length}`).join() }

  /** dead iff the latest delete out-stamps the latest insert */
  dead(id: string): boolean {
    const t = this.tombs[id]
    if (!t) return false
    const b = this.births[id]
    return !b || !regNewer(b, t)
  }

  /**
   * The state, as it is stamped into a saved file.
   *
   * `opts.text: false` OMITS the token history — see the note on
   * SyncStateJSON.txt. The default is unchanged and always will be: every
   * bento/slides file in the field was written with `txt` present, and
   * scripts/test-sync-equiv.ts compares these bytes against the engine as
   * shipped.
   *
   * `text: false` is REFUSED without `unsafeOmitTextHistory: true`. Omitting the
   * history silently loses edits to different blocks on a snapshot reunion (the
   * note on SyncStateJSON.txt has the mechanism); no shipping stamp path may use
   * it, so a lean stamp must be an explicit, acknowledged act — the rigs that
   * measure the lean shape pass the flag. This is the wall that stops a future
   * size optimisation from wiring `stampInto` to a silent data loss.
   *
   * KEY ORDER IS PART OF THE FORMAT. `txt` is emitted in its original position
   * rather than appended, so a state WITH text is byte-identical whichever
   * call site produced it.
   */
  toJSON(opts: { text?: boolean; unsafeOmitTextHistory?: boolean } = {}): SyncStateJSON {
    if (opts.text === false && !opts.unsafeOmitTextHistory)
      throw new Error(
        'SyncState.toJSON({ text: false }) omits per-node token history, which silently LOSES ' +
        'edits to different blocks when a copy is reunited by snapshot (mergeSnapshot) — see the ' +
        'SyncStateJSON.txt note and docs/DECISIONS.md 2026-09-17. No shipping stamp path may use ' +
        'it; a rig that intends the lean shape passes { text: false, unsafeOmitTextHistory: true }.',
      )
    const { txt, stash } = withoutDeleted(this), lack = this.lack(true)
    return {
      v: SYNC_V,
      lamport: this.lamport,
      vv: this.vv,
      // the sender rule: a stamped/snapshot state never carries a doc-level
      // register this peer may not emit (non-content, skipDoc, or unknown)
      regs: this.outboundRegs(),
      pos: this.pos,
      births: this.births,
      tombs: this.tombs,
      ...(opts.text === false ? {} : { txt }),
      stash,
      limbo: this.limbo,
      ...(lack ? { lack } : {}),
    }
  }

  /** What `vv` covers and this copy does not have; `waiting`: nor its state, as the edit
   *  is here and still waits. */
  lack(waiting = false): Lack | undefined {
    const out: Lack = {}
    for (const [a, ns] of Object.entries(this.lacks)) if (ns.size) out[a] = [...ns]
    if (waiting) for (const ops of Object.values(this.pending)) for (const o of ops) if (this.matters(o)) (out[o.a] ??= []).push(o.s)
    const as = Object.keys(out).sort()
    return as.length ? Object.fromEntries(as.map((a) => [a, [...new Set(out[a])].sort((x, y) => x - y)])) : undefined
  }

  /** Can this waiting edit still have an effect? Not when its node was deleted since, or
   *  something newer is in its place. */
  private matters(o: Op): boolean {
    if (!this.goodOp(o)) return true // junk after a gap: whoever takes it only counts it
    const node = o.op === 'set' ? o.el ?? o.sl ?? DOC_NODE : o.op === 'txt' ? o.el : o.id
    const beaten = (r: Reg | undefined) => !!r && !newer(o.l, o.a, r)
    const born = this.births[node], tomb = this.tombs[node]
    if (o.op === 'txt') {
      const set = this.regs[`${node} ${this.S.text}`]
      return !(this.dead(node) && cmpReg(tomb, o.sd) > 0) && !(born && o.sd[0] < born[0]) && !(set && setBeatsSeed(set, o.sd))
    }
    // deleted: what is newer than the delete stays. Who made it had not heard of that
    if (this.dead(node) && beaten(tomb)) return false
    if (o.op === 'set') return !beaten(this.regs[`${node} ${o.k}`]) && !beaten(born)
    return o.op !== 'ord' || !beaten(this.pos[node]?.r)
  }

  /**
   * The edits that wait here, to be sent again: the room is about to drop them, as a
   * snapshot covers their numbers and does not hold them. Not without end (WAIT_SIZE,
   * WAIT_AGE); what is left out, the snapshot's `lack` still names.
   */
  waiting(): Op[] {
    const all = new Map<string, Op>()
    for (const m of [this.pending, this.gap]) for (const ops of Object.values(m)) for (const o of ops)
      if (!protoOp(o) && !(this.lamport - o.l > WAIT_AGE) && this.matters(o)) all.set(`${o.a} ${o.s}`, o)
    let size = 0
    return [...all.values()].sort((x, y) => (x.a < y.a ? -1 : x.a > y.a ? 1 : x.s - y.s))
      .filter((o, i) => (size += JSON.stringify(o).length) <= WAIT_SIZE || !i)
  }

  static fromJSON<T extends SyncEngine>(this: new (actor: string) => T, actor: string, j: SyncStateJSON): T {
    const s = new this(actor)
    if (j.v !== SYNC_V) return s // pre-v2 state keyed elements by bare id — unusable
    s.lamport = j.lamport
    s.vv = j.vv ?? {}
    s.seq = s.vv[actor] ?? 0
    // Loaded state follows the same rule as the wire: a doc-level register this
    // peer would IGNORE inbound (skipDoc, or a key its map knows as non-content)
    // is dropped, so state stamped before the allowlist can't replay a history /
    // mode / capability field. Exact by key, so no SYNC_V bump is needed.
    s.regs = {}
    for (const [rk, r] of Object.entries(j.regs ?? {})) {
      if (rk.startsWith(`${DOC_NODE} `) && s.ignoreInboundDocKey(s.docField(rk.slice(DOC_NODE.length + 1)))) continue
      s.regs[rk] = soundReg(r)
    }
    s.pos = j.pos ?? {}
    s.births = j.births ?? {}
    s.tombs = j.tombs ?? {}
    s.txt = j.txt ?? {}
    s.stash = j.stash ?? {}
    s.limbo = j.limbo ?? {}
    for (const [a, ns] of Object.entries(goodLack(j.lack))) s.lacks[a] = new Set(ns.filter((n) => a !== actor && n <= (s.vv[a] ?? 0)))
    return s
  }

  // --- local op minting ----------------------------------------------------

  /** The stamp of the value a node has under `k` now: its own, or that of the insert it came with. */
  heldAt(node: string, k: string): Reg {
    const r = this.regs[`${node} ${k}`], b = node === DOC_NODE ? undefined : this.births[node]
    const [l, a] = !r || (b && regNewer(b, r)) ? b ?? [0, ''] : r
    return [l, a]
  }

  /** What a value written here now stands on (SetOp.pr). */
  private standsOn(node: string, k: string): Reg {
    const r = this.regs[`${node} ${k}`], h = this.heldAt(node, k)
    return r?.[2] && r[1] === this.actor && !cmpReg(r, h) ? r[2] : h
  }

  /** A node is put back: what its values stand on, and what their parts are called, goes with it, each such value once more as an edit of its own. */
  private sayAgain(id: string, sl: string, node: Record<string, unknown>, opts: DiffOpts, push: (o: SetOp) => unknown): void {
    if (opts.prev) for (const { k, on, nm } of opts.back?.(id, node) ?? []) {
      const o = this.put(id === sl ? { sl } : { sl, el: id }, k, node[k], node[k], { prev: true, names: () => nm })
      if (on) { o.pr = [on[0], on[1]]; this.regs[`${id} ${k}`] = regOf(o) }
      push(o)
    }
  }

  /** Write one value here and return the op that says so. `prev`: say what it stands on. */
  private put(at: { sl?: string; el?: string }, k: string, v: unknown, was?: unknown, { prev, names }: DiffOpts = {}): SetOp {
    const node = at.el ?? at.sl ?? DOC_NODE, pr = prev ? this.standsOn(node, k) : undefined
    const nm = pr && names?.(node, k, was, v)
    const o: SetOp = { ...this.stamp(), op: 'set', ...at, k, v: clone(v), ...(pr && { pr }), ...(nm && { nm }) }
    this.regs[`${node} ${k}`] = regOf(o)
    return o
  }

  private stamp(): OpBase {
    this.lamport++
    this.seq++
    this.vv[this.actor] = this.seq
    return { a: this.actor, s: this.seq, l: this.lamport }
  }

  /**
   * Adopt a document that has never synced: assign deterministic pos entries
   * from current array order (both replicas of the same file derive the same
   * keys) with the null register [0,''] that loses to every real op.
   */
  adopt(doc: BentoDoc) {
    const ns = P(this.S, doc).length
    P(this.S, doc).forEach((sl, i) => {
      if (!this.pos[sl.id]) this.pos[sl.id] = { p: DOC_NODE, o: spreadKey(i, ns), r: [0, ''] }
      const ne = C(this.S, sl).length
      C(this.S, sl).forEach((el, j) => {
        const k = elKey(sl.id, el.id)
        if (!this.pos[k]) this.pos[k] = { p: sl.id, o: spreadKey(j, ne), r: [0, ''] }
      })
    })
  }

  // --- diffing (local mutations → ops) ------------------------------------

  /**
   * Structural diff between two document snapshots → ops, updating our own
   * registers as it mints (own ops are "pre-applied"; apply() skips them).
   */
  /**
   * What changed between two views of the document, as edits for a reader of it (a live
   * show's audience). NEVER for a room: they are nobody's, and all at clock 0. The reader
   * puts a mark of its own on each batch, and the later one wins. Text goes whole, and places are this room's own order keys, for every
   * node of a list that changed: the reader's may be from another day.
   */
  editsFor(before: BentoDoc, after: BentoDoc, mark: string): Op[] {
    const ops: Op[] = [], same = (x: unknown, y: unknown) => x === y || JSON.stringify(x) === JSON.stringify(y)
    const add = (o: Record<string, unknown>) => ops.push({ a: mark, s: ops.length + 1, l: 0, ...o } as unknown as Op)
    const fields = (x: object, y: object, at: Record<string, unknown>, skip: (k: string) => boolean) => {
      const was = x as Record<string, unknown>, now = y as Record<string, unknown>
      for (const k of new Set([...Object.keys(was), ...Object.keys(now)])) if (k !== 'id' && !skip(k) && !same(was[k], now[k])) add({ op: 'set', ...at, k, v: now[k] })
    }
    fields(before, after, {}, (k) => k === this.S.parents || !this.outboundDocKey(k) || this.S.maps.has(k))
    for (const m of this.S.maps) {
      const was = ((before as unknown as Record<string, object>)[m] ?? {}) as Record<string, unknown>, now = ((after as unknown as Record<string, object>)[m] ?? {}) as Record<string, unknown>
      for (const k of new Set([...Object.keys(was), ...Object.keys(now)])) if (!same(was[k], now[k])) add({ op: 'set', k: `${m}.${k}`, v: now[k] })
    }
    const list = (was: string[], now: string[], kind: 'slide' | 'element', sl?: string) => {
      const had = new Set(was), has = new Set(now)
      if (now.some((id) => !had.has(id)) || !same(was.filter((id) => has.has(id)), now))
        for (const id of now) add({ op: 'ord', kind, id, ord: this.pos[id].o, ...(sl ? { sl } : {}) })
    }
    const old = new Map(P(this.S, before).map((s) => [s.id, s])), now = new Set(P(this.S, after).map((s) => s.id))
    const kids = (s: Slide) => C(this.S, s).map((e) => elKey(s.id, e.id))
    for (const [id, s] of old) if (!now.has(id)) add({ op: 'del', kind: 'slide', id, cas: kids(s) })
    for (const s of P(this.S, after)) {
      const was = old.get(s.id)
      if (!was) { add({ op: 'ins', kind: 'slide', id: s.id, ord: this.pos[s.id]?.o ?? 'V', node: s }); list([], kids(s), 'element', s.id); continue }
      fields(was, s, { sl: s.id }, (k) => k === this.S.children)
      const els = new Map(C(this.S, was).map((e) => [e.id, e])), here = new Set(C(this.S, s).map((e) => e.id))
      for (const id of els.keys()) if (!here.has(id)) add({ op: 'del', kind: 'element', id: elKey(s.id, id) })
      for (const e of C(this.S, s)) {
        const x = els.get(e.id), id = elKey(s.id, e.id)
        if (x) fields(x, e, { sl: s.id, el: id }, () => false)
        else add({ op: 'ins', kind: 'element', id, sl: s.id, ord: this.pos[id]?.o ?? 'V', node: e })
      }
      list(kids(was), kids(s), 'element', s.id)
    }
    list([...old.keys()], P(this.S, after).map((s) => s.id), 'slide')
    return ops
  }

  /** The register keys of `doc`'s synced document fields. */
  private docKeys(doc: BentoDoc): string[] {
    return Object.keys(doc).flatMap((k) => (k === this.S.parents || !this.outboundDocKey(k) ? []
      : this.S.maps.has(k) ? Object.keys((doc as unknown as Record<string, object>)[k] ?? {}).map((ak) => `${k}.${ak}`) : [k]))
  }

  /** Make `doc` the snapshot's, on an engine that has seen nothing: for a reader with
   *  no edits of its own. A refused snapshot changes nothing. */
  takeSnapshot(doc: BentoDoc, rdoc: BentoDoc, rstate: SyncStateJSON): ApplyResult {
    const was = P(this.S, doc).splice(0)
    // it has no stamps: its document fields count as the oldest there are, and so does
    // the lack of one that is held here
    if (isObj(rdoc) && isObj(rstate.regs) && !Object.keys(rstate.regs).some((k) => k.startsWith(`${DOC_NODE} `)))
      rstate = { ...rstate, regs: { ...rstate.regs, ...Object.fromEntries([...this.docKeys(doc).filter((k) => !this.mapKey(k)), ...this.docKeys(rdoc)].map((k) => [`${DOC_NODE} ${k}`, [0, ''] as Reg])) } }
    const res = this.mergeSnapshot(doc, rdoc, rstate)
    if (!P(this.S, doc).length) { P(this.S, doc).push(...was); res.changed = false }
    return res
  }

  diff(before: BentoDoc, after: BentoDoc, opts: DiffOpts = {}): Op[] {
    const from = this.seq
    // a throw means none of these ops is sent, so none may keep its number
    try { return this.mint(before, after, opts) } catch (err) { this.vv[this.actor] = this.seq = from; throw err }
  }

  /** How large a node, or its text, is now, measured as `Lost.size` was. */
  private lostSize(node: Record<string, unknown>, { what, kids }: Pick<Lost, 'what' | 'kids'>): number {
    return JSON.stringify(what === 'text' ? node[this.S.text] ?? null : kids || !this.S.children ? node : { ...node, [this.S.children]: 0 }).length
  }

  /** The `Lost` for an op of ours that no peer got; undefined when a later op makes it good. */
  lostBy(op: Op): [id: string, Lost] | undefined {
    if (op.op === 'txt') return [op.el, { what: 'text', size: JSON.stringify(op).length }]
    if (op.op !== 'ins') return undefined
    const node = op.node as unknown as Record<string, unknown>
    const kids = op.kind === 'slide' && this.S.children !== null && C(this.S, op.node as Slide).length > 0
    return [op.id, { what: 'node', kids, size: this.lostSize(node, { what: 'node', kids }) }]
  }

  private mint(before: BentoDoc, after: BentoDoc, opts: DiffOpts): Op[] {
    const ops: Op[] = []
    this.seededInDiff.length = 0
    const push = <T extends Op>(o: T): T => {
      ops.push(o)
      return o
    }

    // ---- doc-level props
    const b = before as unknown as Record<string, unknown>
    const a = after as unknown as Record<string, unknown>
    for (const k of new Set([...Object.keys(b), ...Object.keys(a)])) {
      // The sender rule: only content-class keys (or per-key maps) are diffed.
      // A key this build doesn't classify is never emitted — and so a field it
      // doesn't know can never be DELETED by it either: silence is not a del.
      if (!this.outboundDocKey(k)) continue
      // `assets` and `blobs` are per-KEY registers, not whole-map ones, so two
      // people adding different assets concurrently both keep theirs.
      if (this.S.maps.has(k)) {
        const ba = (b[k] ?? {}) as Record<string, unknown>
        const aa = (a[k] ?? {}) as Record<string, unknown>
        for (const ak of new Set([...Object.keys(ba), ...Object.keys(aa)])) {
          if (JSON.stringify(ba[ak]) === JSON.stringify(aa[ak])) continue
          // An asset too big to ride in an op is skipped here and travels as a
          // blob instead: the session uploads it and publishes a reference
          // under `blobs.<key>`, which IS small enough. Deletions still sync
          // (v === undefined), so removing an asset is never stranded.
          if (k === 'assets' && typeof aa[ak] === 'string' && (aa[ak] as string).length > BLOB_INLINE_MAX) continue
          push(this.put({}, `${k}.${ak}`, aa[ak], ba[ak], opts))
        }
        continue
      }
      if (JSON.stringify(b[k]) === JSON.stringify(a[k])) continue
      push(this.put({}, k, a[k], b[k], opts))
    }

    // ---- slides by id; elements by COMPOSITE key (slide + bare id) — the
    // same element id on many slides is the morph idiom, each copy is its
    // own node. A cross-slide move therefore diffs as del(old)+ins(new).
    const bSlides = new Map(P(this.S, before).map((s) => [s.id, s]))
    const aSlides = new Map(P(this.S, after).map((s) => [s.id, s]))
    const bEls = new Map<string, { sl: string; el: SlideElement }>()
    const aEls = new Map<string, { sl: string; el: SlideElement }>()
    P(this.S, before).forEach((s) => C(this.S, s).forEach((el) => bEls.set(elKey(s.id, el.id), { sl: s.id, el })))
    P(this.S, after).forEach((s) => C(this.S, s).forEach((el) => aEls.set(elKey(s.id, el.id), { sl: s.id, el })))

    // What peers never got (DiffOpts.lost) goes whole once it fits, not as a
    // change to something they lack.
    const whole = new Set<string>()
    for (const [id, was] of opts.lost ?? []) {
      const child = id.includes(SEP), from = child ? bEls.get(id) : undefined
      const old = (child ? from?.el : bSlides.get(id)) as Record<string, unknown> | undefined
      const now = (child ? aEls.get(id)?.el : aSlides.get(id)) as Record<string, unknown> | undefined
      if (old && now) {
        // smaller than what was refused, or a relay with a smaller limit would be sent it for ever
        if (this.lostSize(now, was) >= was.size) continue
        if (was.what === 'text') { // no text before: the differ sets the whole of it
          const bare = { ...old, [this.S.text]: null }
          if (child) bEls.set(id, { sl: from!.sl, el: bare as unknown as SlideElement })
          else bSlides.set(id, bare as unknown as Slide)
        } else {
          if (tooLargeForFrame(JSON.stringify(child || !this.S.children ? now : { ...now, [this.S.children]: [] }))) continue
          whole.add(id)
          ;(child ? bEls : bSlides).delete(id)
        }
      } else if (!old && !now && !this.dead(id)) continue // its parent is deleted, which may be taken back
      opts.lost!.delete(id)
    }

    // deleted slides (cascade the elements the deleter saw, minus survivors)
    for (const [id, sl] of bSlides) {
      if (aSlides.has(id)) continue
      const cas = C(this.S, sl).map((e) => elKey(id, e.id)).filter((k) => !aEls.has(k))
      for (const k of [id, ...cas]) opts.going?.(k)
      const o = push<DelOp>({ ...this.stamp(), op: 'del', kind: 'slide', id, cas })
      this.tombs[id] = [o.l, o.a]
      this.stashNode(sl as unknown as Record<string, unknown>, id)
      cas.forEach((ek) => {
        this.tombs[ek] = [o.l, o.a]
        const node = C(this.S, sl).find((e) => elKey(id, e.id) === ek)
        if (node) this.stashNode(node as unknown as Record<string, unknown>, ek)
        delete this.limbo[ek]
        delete this.txt[ek] // local tomb is the freshest stamp — always out-ranks
      })
    }
    // inserted (or resurrected) slides
    /** children of a large new slide, by key → order key: each goes as an op of its own */
    const apart = new Map<string, string>()
    const afterIds = P(this.S, after).map((s) => s.id)
    for (let i = 0; i < afterIds.length; i++) {
      const id = afterIds[i]
      if (bSlides.has(id)) continue
      const sl = aSlides.get(id)!
      const ord = this.keyAround(DOC_NODE, afterIds, i)
      const node = clone(sl)
      const split = this.S.children !== null && C(this.S, sl).length > 0 && tooLargeForFrame(JSON.stringify(sl))
      if (split) setC(this.S, node, [])
      const o = push<InsOp>({ ...this.stamp(), op: 'ins', kind: 'slide', id, ord, node })
      this.births[id] = [o.l, o.a]
      this.pos[id] = { p: DOC_NODE, o: ord, r: [o.l, o.a] }
      delete this.txt[id]
      delete this.stash[id] // fresh birth voids parked values (receivers do this in replayStash)
      const ne = C(this.S, sl).length
      C(this.S, sl).forEach((el, j) => {
        const k = elKey(id, el.id)
        if (split) { apart.set(k, spreadKey(j, ne)); return }
        this.births[k] = [o.l, o.a]
        this.pos[k] = { p: id, o: spreadKey(j, ne), r: [o.l, o.a] }
        delete this.txt[k] // rebirth voids stale text generations
        delete this.stash[k]
      })
    }
    // kept slides: prop diffs
    for (const [id, sl] of aSlides) {
      const prev = bSlides.get(id)
      if (!prev || prev === sl) continue
      const bp = prev as unknown as Record<string, unknown>
      const ap = sl as unknown as Record<string, unknown>
      for (const k of new Set([...Object.keys(bp), ...Object.keys(ap)])) {
        if (k === this.S.children || k === 'id') continue
        if (JSON.stringify(bp[k]) === JSON.stringify(ap[k])) continue
        // Text on a PARENT gets the same token RGA as text on a child. An app
        // whose text lives one level up (bento/type: a block IS the paragraph)
        // would otherwise get a last-writer-wins register here, and two people
        // typing in one paragraph would silently destroy each other's work.
        if (k === this.S.text && opts.text && typeof bp[k] === 'string' && typeof ap[k] === 'string') {
          const t = this.diffText(id, bp[k] as string, ap[k] as string, opts.places)
          if (t) {
            t.forEach(push)
            continue
          }
        }
        push(this.put({ sl: id }, k, ap[k], bp[k], opts))
        if (k === this.S.text) delete this.txt[id] // LWW reset wins over RGA state
      }
    }
    // what came back with its slide
    for (const [id, sl] of aSlides) if (!bSlides.has(id) && this.tombs[id]) {
      this.sayAgain(id, id, { ...(sl as unknown as Record<string, unknown>), [this.S.children ?? '']: undefined }, opts, push)
      for (const el of C(this.S, sl)) {
        const k = elKey(id, el.id)
        if (this.tombs[k] && !apart.has(k)) this.sayAgain(k, id, el as unknown as Record<string, unknown>, opts, push)
      }
    }
    // slide order: minimal ord ops (keep the longest already-ordered run).
    // ALL ids participate — fresh inserts got keys above, but the reorder
    // pass must see them or its re-keying can leapfrog their positions
    this.diffOrder(afterIds, DOC_NODE, 'slide', push)

    // ---- elements
    for (const [id, rec] of bEls) {
      if (aEls.has(id)) continue
      if (this.tombs[id] && this.dead(id)) continue // died with its slide above
      opts.going?.(id)
      const o = push<DelOp>({ ...this.stamp(), op: 'del', kind: 'element', id })
      this.tombs[id] = [o.l, o.a]
      this.stashNode(rec.el as unknown as Record<string, unknown>, id)
      delete this.limbo[id]
      delete this.txt[id]
    }
    /** what is another in one element */
    const inside = (id: string, sl: string, bp: Record<string, unknown>, ap: Record<string, unknown>): void => {
      if (JSON.stringify(bp) === JSON.stringify(ap)) return
      for (const k of new Set([...Object.keys(bp), ...Object.keys(ap)])) {
        if (k === 'id') continue
        if (JSON.stringify(bp[k]) === JSON.stringify(ap[k])) continue
        if (k === this.S.text && opts.text && typeof bp[this.S.text] === 'string' && typeof ap[this.S.text] === 'string') {
          const t = this.diffText(id, bp[this.S.text] as string, ap[this.S.text] as string, opts.places)
          if (t) {
            t.forEach(push)
            continue
          }
        }
        push(this.put({ sl, el: id }, k, ap[k], bp[k], opts))
        if (k === this.S.text) delete this.txt[id] // LWW reset wins over RGA state
      }
    }
    for (const [id, { sl, el }] of aEls) {
      const prev = bEls.get(id)
      if (!prev || apart.has(id)) {
        let ord = apart.get(id)
        if (ord === undefined) {
          if (!whole.has(id) && this.births[id] && !this.dead(id) && this.pos[id]?.p === sl) continue // came with a fresh slide ins above
          const sib = C(this.S, aSlides.get(sl)!).map((e) => elKey(sl, e.id))
          ord = this.keyAround(sl, sib, sib.indexOf(id))
        }
        const o = push<InsOp>({ ...this.stamp(), op: 'ins', kind: 'element', id, sl, ord, node: clone(el) })
        this.births[id] = [o.l, o.a]
        this.pos[id] = { p: sl, o: ord, r: [o.l, o.a] }
        delete this.txt[id] // rebirth voids stale text generations
        delete this.stash[id]
        if (this.tombs[id]) this.sayAgain(id, sl, el as unknown as Record<string, unknown>, opts, push)
        continue
      }
      if (prev.el !== el) inside(id, sl, prev.el as unknown as Record<string, unknown>, el as unknown as Record<string, unknown>)
      // no cross-slide move branch: the composite key IS (slide, id), so a
      // moved element always lands in the delete/insert passes above
    }
    for (const [id, was] of opts.parked ?? []) if (this.limbo[id]) inside(id, keySlide(id), JSON.parse(was), this.limbo[id] as unknown as Record<string, unknown>)
    // element order within each surviving slide (all ids — see slide pass)
    for (const [id, sl] of aSlides) {
      if (!bSlides.has(id)) continue
      this.diffOrder(C(this.S, sl).map((e) => elKey(id, e.id)), id, 'element', push)
    }

    // remote ops that pended awaiting a seed can resolve against seeds this
    // diff just created — drained AFTER diffing so comparisons stay stable
    for (const el of this.seededInDiff) this.drainPending(after, el)
    this.seededInDiff.length = 0

    return ops
  }

  private seededInDiff: string[] = []

  /** ord key for position i within the id list `ids` under parent `p`. */
  private keyAround(p: string, ids: string[], i: number): string {
    const ordOf = (id: string | undefined) =>
      id && this.pos[id] && this.pos[id].p === p ? this.pos[id].o : undefined
    let lo = ''
    for (let k = i - 1; k >= 0; k--) {
      const o = ordOf(ids[k])
      if (o) {
        lo = o
        break
      }
    }
    let hi = ''
    for (let k = i + 1; k < ids.length; k++) {
      const o = ordOf(ids[k])
      if (o && (!lo || o > lo)) {
        hi = o
        break
      }
    }
    return keyBetween(lo, hi)
  }

  /**
   * Emit ord ops for ids whose relative order changed: keep a longest
   * increasing run (by current pos key) untouched, re-key the rest.
   */
  private diffOrder(
    ids: string[],
    parent: string,
    kind: 'slide' | 'element',
    push: <T extends Op>(o: T) => T,
  ) {
    if (ids.some((id) => !this.pos[id])) return // unknown ids — keyed this diff
    const keys = ids.map((id) => this.pos[id].o + ' ' + id)
    const keep = new Set(longestIncreasing(keys))
    for (let i = 0; i < ids.length; i++) {
      if (keep.has(i) && this.pos[ids[i]].p === parent) continue
      const id = ids[i]
      let lo = ''
      for (let k = i - 1; k >= 0; k--) {
        const e = this.pos[ids[k]]
        if (e && e.p === parent) {
          lo = e.o
          break
        }
      }
      let hi = ''
      for (let k = i + 1; k < ids.length; k++) {
        if (!keep.has(k)) continue
        const e = this.pos[ids[k]]
        if (e && e.p === parent && e.o > lo) {
          hi = e.o
          break
        }
      }
      const ord = keyBetween(lo, hi)
      const o = push<OrdOp>({
        ...this.stamp(),
        op: 'ord',
        kind,
        id,
        ord,
        ...(kind === 'element' ? { sl: parent } : {}),
      })
      this.pos[id] = { p: parent, o: ord, r: [o.l, o.a] }
    }
  }

  /**
   * After a LOCAL diff: `ord` ops for what this copy shows in an order that its own
   * keys do not give. Two copies that insert at one spot mint the SAME key for both
   * nodes, and every copy sorts those by id. No key fits between them, so a node put
   * there got one past both: only its author saw it in between. Here the second of
   * the two is re-keyed past it. Runs apart from `diff`, whose ops for a
   * given change stay those of every shipped file (scripts/test-sync-equiv.ts).
   *
   * Nobody moved that node, so its stamp is only just past the position it
   * replaces: someone who drags it meanwhile wins. Ops are added to `ops` as they are
   * minted, so none is lost with its number if a later one throws.
   */
  untie(doc: BentoDoc, ops: Op[]) {
    const walk = (ids: string[], parent: string, kind: 'slide' | 'element') => {
      // an id twice in one list (a damaged file) has one key for two places: nothing to repair
      if (ids.some((id) => this.pos[id]?.p !== parent) || new Set(ids).size < ids.length) return
      let last = '' // the key and id before this one, as every copy sorts them (rematerialize)
      for (let i = 0; i < ids.length; i++) {
        const id = ids[i], key = this.pos[id].o + ' ' + id
        if (key > last) { last = key; continue }
        const lo = this.pos[ids[i - 1]].o
        const next = ids.slice(i + 1).find((x) => this.pos[x].o > lo)
        const ord = keyBetween(lo, next ? this.pos[next].o : '')
        const l = this.pos[id].r[0] + 1
        const o: OrdOp = { ...this.stamp(), l, op: 'ord', kind, id, ord, ...(kind === 'element' ? { sl: parent } : {}) }
        ops.push(o)
        this.pos[id] = { p: parent, o: ord, r: [o.l, o.a] }
        last = ord + ' ' + id
      }
    }
    walk(P(this.S, doc).map((s) => s.id), DOC_NODE, 'slide')
    if (this.S.children) for (const s of P(this.S, doc)) walk(C(this.S, s).map((e) => elKey(s.id, e.id)), s.id, 'element')
  }

  // --- text RGA (M3) -------------------------------------------------------

  /** local html edit → txt op, several for a very large one (or null → caller falls back to set-html) */
  private diffText(el: string, oldHtml: string, newHtml: string, places = false): TxtOp[] | null {
    const had = !!this.txt[el]
    let st = this.txt[el]
    if (!st) {
      // Deterministic seed: (current html-register/birth lamport, content
      // hash). Concurrent first-editors of the same base derive the SAME
      // seed, so both their edits merge; after a set-html reset or a node
      // rebirth the lamport has grown, so fresh seeds out-rank stale ones.
      const sd: Reg = [
        Math.max(this.regs[`${el} ${this.S.text}`]?.[0] ?? 0, this.births[el]?.[0] ?? 0),
        contentHash(oldHtml),
      ]
      st = this.txt[el] = { sd, toks: seedTokens(sd, oldHtml) }
      this.seededInDiff.push(el)
    }
    if (materialize(st) !== oldHtml) {
      delete this.txt[el] // RGA drifted from the model — heal via LWW reset
      return null
    }
    const vis = st.toks.filter((t) => !t.d)
    const oldT = vis.map((t) => t.t)
    const newT = tokenize(newHtml)
    let p = 0
    while (p < oldT.length && p < newT.length && oldT[p] === newT[p]) p++
    let sOld = oldT.length
    let sNew = newT.length
    while (sOld > p && sNew > p && oldT[sOld - 1] === newT[sNew - 1]) {
      sOld--
      sNew--
    }
    if (places && (inside(oldT, p) || inside(newT, p))) p--
    if (places && (inside(oldT, sOld) || inside(newT, sNew))) sOld++, sNew++
    // `places`: what stays between two changes stays. Deleted and written anew, it would be there
    // twice as soon as somebody else does the same (two people format the same words), and what
    // is typed into it meanwhile would land behind it. Without: one change from the first to the
    // last, as every file up to slides 1.4.0 sends it (scripts/test-sync-equiv.ts).
    const del: string[] = []
    const ins: NonNullable<TxtOp['ins']> = [] // each goes as an op of its own: token ids count from the op
    let o = p
    let n = p
    for (const [ko, kn, len] of [...(places ? keptRuns(oldT.slice(p, sOld), newT.slice(p, sNew)) : []), [sOld - p, sNew - p, 0]]) {
      for (const t of vis.slice(o, p + ko)) del.push(t.id)
      if (p + kn > n) ins.push({ at: o > 0 ? vis[o - 1].id : '^', toks: newT.slice(n, p + kn) })
      o = p + ko + len
      n = p + kn + len
    }
    const ops: TxtOp[] = []
    for (let i = 0; i < Math.max(1, ins.length); i++) {
      const part = this.splitText({
        a: this.actor, s: this.seq + ops.length + 1, l: ++this.lamport, // its tokens use the clock, so it moves now
        op: 'txt',
        el,
        sd: st.sd,
        ...(had || i ? {} : { base: oldHtml }),
        ...(del.length && !i ? { del } : {}),
        ...(ins[i] ? { ins: [ins[i]] } : {}),
      })
      if (!part) {
        delete this.txt[el]
        return null // one piece no frame can carry: never send only the others
      }
      ops.push(...part)
    }
    for (const o of ops) applyTxtToState(st, o)
    if (materialize(st) !== newHtml) {
      delete this.txt[el]
      return null // self-heal: fall back to whole-value set
    }
    this.vv[this.actor] = this.seq += ops.length // only now are they sure to be sent
    return ops
  }

  /** One text op as several that each fit a frame; itself, untouched, when it already does; null when no split can. */
  private splitText(op: TxtOp): TxtOp[] | null {
    if (!tooLargeForFrame(JSON.stringify(op))) return [op]
    const { del = [], ins = [], ...head } = op
    const out: TxtOp[] = []
    const add = (part: Pick<TxtOp, 'del' | 'ins'>) => {
      const { base: _base, ...rest } = head
      out.push(out.length ? { ...rest, s: op.s + out.length, l: ++this.lamport, ...part } : { ...head, ...part })
      return out[out.length - 1]
    }
    const chunks = <T>(list: T[]): T[][] => {
      const cut: T[][] = []
      // the first op also carries `base`: a large one goes with a single entry
      let size = out.length ? 0 : (op.base ?? '').length
      for (const x of list) {
        const n = JSON.stringify(x).length + 1
        if (!cut.length || (cut[cut.length - 1].length && size + n > OP_PART)) {
          if (cut.length) size = 0
          cut.push([])
        }
        cut[cut.length - 1].push(x)
        size += n
      }
      return cut
    }
    for (const part of chunks(del)) add({ del: part })
    for (const { at, toks } of ins) {
      let after = at
      for (const part of chunks(toks)) {
        const o = add({ ins: [{ at: after, toks: part }] })
        after = `${o.l}.${o.a}.${part.length - 1}` // the last one just added (applyTxtToState names them)
      }
    }
    return out.some((o) => tooLargeForFrame(JSON.stringify(o))) ? null : out
  }

  // --- applying remote ops -------------------------------------------------

  apply(doc: BentoDoc, ops: Op[]): ApplyResult {
    const res: ApplyResult = { changed: false, structure: false }
    for (const op of ops) this.applyOne(doc, op, res)
    if (res.structure) this.rematerialize(doc)
    return res
  }

  /** A value the engine itself reads: a node's identity, a parent's child
   *  list, or a per-key map that is not an object. No honest peer sets one. */
  private structural(node: string, k: string, v: unknown): boolean {
    if (node === DOC_NODE) return this.S.maps.has(k) && v != null && typeof v !== 'object'
    return k === 'id' || (k === this.S.children && !node.includes(SEP))
  }

  private goodNode(kind: unknown, key: unknown, node: unknown): boolean {
    if (!keyOf(kind, key) || !keyable(node)) return false
    const n = node as Slide
    if (kind === 'element') return this.S.children !== null && key === elKey(keySlide(key), n.id)
    return key === n.id && Array.isArray(C(this.S, n)) && C(this.S, n).every(keyable)
  }

  /** Is this op shaped so that applying it cannot break sync? Ordinary
   *  property values and stamp contents are not judged. */
  private goodOp(op: Op): boolean {
    switch (op.op) {
      case 'set': {
        const node: unknown = op.el ?? op.sl ?? DOC_NODE
        return isStr(node) && isStr(op.k) && !this.structural(node, op.k, op.v)
      }
      case 'ins':
        return isStr(op.ord) && this.goodNode(op.kind, op.id, op.node) &&
          (op.kind === 'slide' || keyOf(op.kind, op.id, op.sl ?? null))
      case 'del':
        return keyOf(op.kind, op.id) && strs(op.cas) && (op.cas ?? []).every((k) => k.startsWith(op.id + SEP))
      case 'ord':
        return isStr(op.ord) && keyOf(op.kind, op.id, op.sl)
      case 'txt':
        return isStr(op.el) && isStamp(op.sd) && (op.base === undefined || isStr(op.base)) && strs(op.del) &&
          (op.ins == null || (Array.isArray(op.ins) && op.ins.every((g) => isObj(g) && Array.isArray(g.toks) && strs(g.toks))))
    }
    return true
  }

  /** A snapshot without the items that would break sync: a refused node takes
   *  its own records with it. Null when there is no parent list to read. */
  private goodSnapshot(rdoc: BentoDoc, st: SyncStateJSON): [BentoDoc, SyncStateJSON] | null {
    const all: unknown = isObj(rdoc) && P(this.S, rdoc)
    if (!Array.isArray(all)) return null
    const slides: Slide[] = []
    const held = new Set<string>()
    for (const s of all) {
      const kids: unknown = isObj(s) && C(this.S, s as Slide)
      if (!Array.isArray(kids)) continue
      const copy = { ...s }
      setC(this.S, copy, kids.filter(keyable))
      if (!this.goodNode('slide', s.id, copy)) continue
      slides.push(copy)
      held.add(s.id)
      for (const e of C(this.S, copy)) held.add(elKey(s.id, e.id))
    }
    const bad = new Set<unknown>()
    for (const s of all) if (isObj(s) && !held.has(s.id as string)) bad.add(s.id)
    const limbo = pick(st.limbo, (k, el) => (this.goodNode('element', k, el) && !bad.has(keySlide(k))) || (!held.has(k) && bad.add(k), false))
    bad.delete(DOC_NODE) // a junk node with that name must not refuse the document's own fields
    const ok = (id: string) => !bad.has(id) && !(id.includes(SEP) && bad.has(keySlide(id)))
    return [{ ...rdoc, [this.S.parents]: slides }, {
      ...st,
      limbo,
      // leaves our own sequence room to go on from a claimed one
      vv: pick(st.vv, (_, s) => Number.isSafeInteger(s) && s >= 0 && s <= 2 ** 52),
      // the document is not a node: it is never reborn
      births: pick(st.births, (id, r) => isStamp(r) && id !== DOC_NODE && ok(id)),
      tombs: pick(st.tombs, (id, r) => isStamp(r) && ok(id)),
      pos: pick(st.pos, (id, e) => isObj(e) && isStamp(e.r) && isStr(e.o) && ok(id) &&
        (id.includes(SEP) ? e.p === keySlide(id) : e.p === DOC_NODE)),
      regs: pick(st.regs, (rk, r) => {
        const [node, k] = [rk.slice(0, rk.indexOf(' ')), rk.slice(rk.indexOf(' ') + 1)]
        return isStamp(r) && ok(node) && !this.structural(node, k, (rdoc as Record<string, unknown>)[k])
      }),
      txt: pick(st.txt, (id, t) => ok(id) && isObj(t) && isStamp(t.sd) && strs(t.pd) &&
        Array.isArray(t.toks) && t.toks.every((x: unknown) => isObj(x) && isStr(x.id) && isStr(x.t))),
    }]
  }

  private applyOne(doc: BentoDoc, op: Op, res: ApplyResult) {
    if (!isOp(op)) return
    if (op.a === this.actor) return // own ops are pre-applied at diff time
    // An actor id is used as a key in vv / gap; a prototype-shaped one is no real
    // peer, so it is dropped before it can touch either table.
    if (protoName(op.a)) return
    const seen = this.vv[op.a] ?? 0
    if (op.s <= seen) {
      // a duplicate, unless it is one that a snapshot counted without having it
      if (this.lacks[op.a]?.delete(op.s)) this.applyEffect(doc, op, res)
      return
    }
    if (op.s > seen + 1) {
      // gap — buffer until the missing ops arrive (catch-up fills them)
      const g = (this.gap[op.a] ??= [])
      if (!g.some((o) => o.s === op.s)) {
        g.push(op)
        g.sort((x, y) => x.s - y.s)
      }
      return
    }
    this.vv[op.a] = op.s
    this.applyEffect(doc, op, res)
    this.closeGap(doc, op.a, res)
  }

  /** The edits after a gap whose turn has come. */
  private closeGap(doc: BentoDoc, a: string, res: ApplyResult) {
    const g = this.gap[a]
    while (g && g.length && g[0].s <= (this.vv[a] ?? 0) + 1) {
      const next = g.shift()!
      if (next.s <= (this.vv[a] ?? 0)) continue // came another way
      this.vv[a] = next.s
      this.applyEffect(doc, next, res)
    }
  }

  /** Move our clock up to a peer's accepted stamp (see CLOCK_FREE). */
  private witness(l: number) {
    const from = Math.max(this.lamport, CLOCK_FREE)
    if (l > this.lamport) this.lamport = l <= from + CLOCK_REACH ? l : from + CLOCK_STEP
  }

  private applyEffect(doc: BentoDoc, op: Op, res: ApplyResult) {
    // A prototype-shaped name anywhere in the op: CONSUMED, never applied. The
    // version vector already advanced in applyOne, so the sender's later ops
    // still deliver — dropping it from the sequence would stall them.
    if (protoOp(op)) {
      dbg(String((op as { el?: string }).el ?? '?'), `${op.op} DROP prototype-shaped name`)
      return
    }
    if (!isClock(op.l) || !this.goodOp(op)) return // refused the same way: consumed, never applied
    // A FLAT document has no element layer, so an element-scoped op has
    // nowhere to land. It should never arrive — peers in a room share a shape
    // — but the frame came off the wire, and materializing it would either
    // throw against the frozen child array or invent a key the format does not
    // have. Dropping is the only safe reading, and the version vector still
    // advanced in applyOne, so delivery does not stall behind it.
    const scope = op as Partial<{ el: string; kind: string; id: string }>
    // `el` does NOT mean "element" on a txt op — there it is the NODE key,
    // which for a flat document is the block's own id. Reading it as an
    // element key here dropped every collaborative keystroke type would ever
    // send, while structure ops kept converging: the rig saw one author's
    // edits land and the other's silently vanish.
    const elementScoped = scope.kind === 'element' ||
      (op.op === 'txt' ? String(scope.el).includes(SEP) : scope.el !== undefined)
    if (this.S.children === null && elementScoped) {
      dbg(scope.el ?? scope.id ?? '?', `${op.op} DROP no element layer in this shape`)
      return
    }
    this.witness(op.l) // only an accepted op moves our clock
    switch (op.op) {
      case 'set':
        this.applySet(doc, op, res)
        break
      case 'ins':
        this.applyIns(doc, op, res)
        break
      case 'del':
        this.applyDel(doc, op, res)
        break
      case 'ord':
        this.applyOrd(doc, op, res)
        break
      case 'txt':
        this.applyTxt(doc, op, res)
        break
    }
  }

  private findSlide(doc: BentoDoc, id: string): Slide | undefined {
    return P(this.S, doc).find((s) => s.id === id)
  }
  /** composite-key lookup: an element node only ever lives on its key's
   * slide (or in limbo) — the same bare id on other slides is other nodes */
  private findEl(doc: BentoDoc, key: string): SlideElement | undefined {
    const s = this.findSlide(doc, keySlide(key))
    const bare = keyEl(key)
    return (s ? C(this.S, s) : undefined)?.find((e) => e.id === bare) ?? this.limbo[key]
  }

  /**
   * Split a doc-level property key into (map, entry) if it addresses a
   * declared map — `assets.logo` → ['assets','logo'].
   *
   * Matched against the SHAPE rather than by looking for a dot: an ordinary
   * property whose name happens to contain one must not be mistaken for a map
   * entry and quietly written into a sub-object.
   */
  private mapKey(k: string): [string, string] | undefined {
    const i = k.indexOf('.')
    if (i <= 0) return undefined
    const field = k.slice(0, i)
    return this.S.maps.has(field) ? [field, k.slice(i + 1)] : undefined
  }

  /** either level: composite keys carry SEP, parent ids never do */
  /** A node by its key, or the document itself. */
  nodeAt(doc: BentoDoc, id: string): Record<string, unknown> | undefined {
    return id === DOC_NODE ? doc as unknown as Record<string, unknown> : this.findNode(doc, id)
  }
  /** A node's text, and its letters if it has any. */
  textAt(doc: BentoDoc, id: string): { html: string; toks?: ReadonlyArray<TxtTok> } | undefined {
    const html = this.nodeAt(doc, id)?.[this.S.text]
    return typeof html === 'string' ? { html, toks: this.txt[id]?.toks } : undefined
  }
  putText(doc: BentoDoc, id: string, html: string): void { const n = this.nodeAt(doc, id); if (n) n[this.S.text] = html }
  /** The nodes that go or come anew with these edits, or with a whole copy in that state. */
  comings(from: readonly Op[] | SyncStateJSON): string[] {
    if (Array.isArray(from)) return (from as readonly Op[]).flatMap((o) => (o.op === 'del' ? [o.id, ...(o.cas ?? [])]
      : o.op === 'txt' ? (!this.txt[o.el] || cmpReg(this.txt[o.el].sd, o.sd) ? [o.el] : [])
      : o.op === 'set' ? (o.k === this.S.text ? [o.el ?? o.sl ?? DOC_NODE] : [])
      : o.op !== 'ins' ? [] : [o.id, ...(o.kind === 'slide' ? C(this.S, o.node as Slide).map((e) => elKey(o.id, e.id)) : [])]))
    const { births = {}, tombs = {}, txt = {} } = from as SyncStateJSON
    const newer = (x: Record<string, Stamp>, y: Record<string, Stamp>) => Object.keys(x ?? {}).filter((id) => isStamp(x[id]) && (!y[id] || regNewer(x[id], y[id])))
    return [...new Set([...newer(births, this.births), ...newer(tombs, this.tombs), ...Object.keys(txt).filter((id) => isStamp(txt[id]?.sd) && (!this.txt[id] || cmpReg(txt[id].sd, this.txt[id].sd)))])]
  }
  private findNode(doc: BentoDoc, id: string): Record<string, unknown> | undefined {
    return (id.includes(SEP) ? this.findEl(doc, id) : this.findSlide(doc, id)) as
      | Record<string, unknown>
      | undefined
  }

  private applySet(doc: BentoDoc, op: SetOp, res: ApplyResult) {
    const nodeId = op.el ?? op.sl ?? DOC_NODE
    // A doc-level key this peer's map knows as non-content (or skipDoc) is never
    // applied, whatever the sender claims — no register, no value. Checked before
    // any bookkeeping so a hostile or older peer leaves no trace. With no class
    // map this is exactly the shipped skipDoc refusal.
    if (nodeId === DOC_NODE && this.ignoreInboundDocKey(this.docField(op.k))) return
    const rk = `${nodeId} ${op.k}`
    if (!newer(op.l, op.a, this.regs[rk])) return
    // birth gate: an ins is a whole-node assignment — sets older than the
    // node's (re)birth are superseded everywhere (register still advances)
    const birth = nodeId !== DOC_NODE ? this.births[nodeId] : undefined
    if (birth && !newer(op.l, op.a, birth)) {
      dbg(nodeId, `set ${op.k}@${op.l},${op.a} GATED by birth ${JSON.stringify(birth)}`)
      this.regs[rk] = regOf(op)
      return
    }
    if (nodeId !== DOC_NODE && this.dead(nodeId)) {
      // register still advances (state convergence) and the value parks in
      // the stash — a resurrecting ins replays stashed values whose regs
      // outrank it, so every replica lands on the same post-resurrect state
      dbg(nodeId, `set ${op.k}@${op.l},${op.a} DEAD-STASH`)
      this.regs[rk] = regOf(op)
      ;(this.stash[nodeId] ??= {})[op.k] =
        op.v === undefined ? { r: [op.l, op.a] } : { v: clone(op.v), r: [op.l, op.a] }
      return
    }
    if (nodeId === DOC_NODE) {
      this.regs[rk] = regOf(op)
      const dot = this.mapKey(op.k)
      if (dot) {
        const [field, ak] = dot
        const map = ((doc as unknown as Record<string, Record<string, unknown>>)[field] ??= {})
        if (op.v === undefined) delete map[ak]
        else map[ak] = clone(op.v)
      } else {
        const d = doc as unknown as Record<string, unknown>
        if (op.v === undefined) delete d[op.k]
        else d[op.k] = clone(op.v)
      }
      res.changed = true
      res.structure = true
      return
    }
    const target = (op.el ? this.findEl(doc, op.el) : this.findSlide(doc, op.sl!)) as
      | Record<string, unknown>
      | undefined
    if (!target) {
      dbg(nodeId, `set ${op.k}@${op.l},${op.a} PEND no-target`)
      ;(this.pending[nodeId] ??= []).push(op)
      return
    }
    // NB: v === undefined means "delete the key" (handled below), and
    // JSON.stringify(undefined) is undefined — String() keeps this debug
    // line from throwing on every property REMOVAL.
    dbg(nodeId, `set ${op.k}@${op.l},${op.a} APPLY ${String(JSON.stringify(op.v)).slice(0, 40)}`)
    if (nodeId !== DOC_NODE && op.k === this.S.text) {
      const gen = this.txt[nodeId]
      if (gen && !setBeatsSeed([op.l, op.a], gen.sd)) {
        // a live text generation outranks this set — value loses, reg advances
        this.regs[rk] = regOf(op)
        return
      }
      dbg(nodeId, `set-text@${op.l},${op.a} RESET kills gen`)
      delete this.txt[nodeId] // the set out-stamps the generation: reset
    }
    this.regs[rk] = regOf(op)
    if (op.v === undefined) delete target[op.k]
    else target[op.k] = clone(op.v)
    res.changed = true
    if (!op.el) res.structure = true // slide props show in the sidebar
  }

  private applyIns(doc: BentoDoc, op: InsOp, res: ApplyResult) {
    const stamp: Stamp = [op.l, op.a]
    if (op.kind === 'slide') {
      // a slide ins = one slide-level assignment + an independent element
      // ins per member. Member processing must NOT be skipped when the
      // slide-level record loses its LWW race — replicas that saw this op
      // first ran it, so everyone must.
      const src = op.node as Slide
      this.insertSlideLevel(doc, op.id, op.ord, src, stamp, res)
      const ne = C(this.S, src).length
      C(this.S, src).forEach((e, j) => this.insertElement(doc, elKey(op.id, e.id), op.id, spreadKey(j, ne), e, stamp, res))
      this.drainPending(doc, op.id)
      C(this.S, src).forEach((e) => this.drainPending(doc, elKey(op.id, e.id)))
    } else {
      this.insertElement(doc, op.id, op.sl!, op.ord, op.node as SlideElement, stamp, res)
      this.drainPending(doc, op.id)
    }
  }

  private insertSlideLevel(doc: BentoDoc, id: string, ord: string, src: Slide, stamp: Stamp, res: ApplyResult) {
    const birth = this.births[id]
    if (birth && !newer(stamp[0], stamp[1], birth)) return // an older create
    this.births[id] = stamp
    if (!this.pos[id] || regNewer(stamp, this.pos[id].r)) this.pos[id] = { p: DOC_NODE, o: ord, r: stamp }
    if (this.txt[id] && this.txt[id].sd[0] < stamp[0]) {
      dbg(id, `slide-ins@${stamp[0]},${stamp[1]} voids gen`)
      delete this.txt[id]
    }
    res.changed = true
    res.structure = true
    if (this.dead(id)) return // a delete still out-stamps this insert
    const existing = this.findSlide(doc, id)
    if (existing) {
      this.assignNode(existing as unknown as Record<string, unknown>, src as unknown as Record<string, unknown>, id, stamp, this.S.children === null ? ['id'] : ['id', this.S.children])
    } else {
      const sl = clone(src)
      setC(this.S, sl, []) // members materialize separately via insertElement
      P(this.S, doc).push(sl)
      this.replayStash(sl as unknown as Record<string, unknown>, id, stamp)
    }
    this.showText(doc, id)
  }

  /** A text generation that is there before its node, or survived the node's death, is what
   *  the node says, whatever the node came with. Left as it came, the next edit here would
   *  find that the two differ, and replace the text for everybody. */
  private showText(doc: BentoDoc, id: string): boolean {
    const gen = this.txt[id], node = gen && this.findNode(doc, id) as Record<string, unknown> | undefined
    if (!node) return false
    const text = materialize(gen)
    if (node[this.S.text] === text) return false
    node[this.S.text] = text
    return true
  }

  private insertElement(doc: BentoDoc, id: string, parent: string, ord: string, node: SlideElement, stamp: Stamp, res: ApplyResult) {
    const birth = this.births[id]
    dbg(id, `insertElement stamp=${JSON.stringify(stamp)} birth=${JSON.stringify(birth)} accepted=${!birth || newer(stamp[0], stamp[1], birth)}`)
    if (birth && !newer(stamp[0], stamp[1], birth)) return // an older create
    this.births[id] = stamp
    if (!this.pos[id] || regNewer(stamp, this.pos[id].r)) this.pos[id] = { p: parent, o: ord, r: stamp }
    // rebirth voids STALE generations only — a late-arriving old ins must
    // not kill a generation seeded above its lamport
    if (this.txt[id] && this.txt[id].sd[0] < stamp[0]) {
      dbg(id, `el-ins@${stamp[0]},${stamp[1]} voids gen`)
      delete this.txt[id]
    }
    res.changed = true
    res.structure = true
    if (this.dead(id)) return // a delete still out-stamps this insert
    const existing = this.findEl(doc, id)
    let live: SlideElement
    if (existing) {
      // the live copy (doc or limbo) keeps applied set-values; the payload
      // assigns over properties whose registers are older than the birth
      this.assignNode(existing as unknown as Record<string, unknown>, node as unknown as Record<string, unknown>, id, stamp, ['id'])
      live = existing
    } else {
      const el = clone(node)
      const p = this.pos[id].p
      const sl = this.findSlide(doc, p)
      if (sl && !this.dead(p)) C(this.S, sl).push(el)
      else this.limbo[id] = el
      this.replayStash(el as unknown as Record<string, unknown>, id, stamp)
      live = el
    }
    // a text generation that survived the node's death (it out-ranked the
    // tomb) is the html authority — re-materialize over the ins payload, with
    // or without the key in it (see applyTxt)
    const g = this.txt[id]
    if (g) (live as unknown as Record<string, string>)[this.S.text] = materialize(g)
  }

  /**
   * Whole-node assignment from an ins payload: every property whose register
   * is OLDER than the (re)birth takes the payload's value; properties with
   * newer registers keep the set-winner (value present locally, or parked in
   * the stash). Runs identically on every replica — including ones where the
   * node never died — which is what makes resurrection convergent.
   */
  private assignNode(node: Record<string, unknown>, payload: Record<string, unknown>, id: string, birth: Reg, skip: string[]) {
    for (const k of new Set([...Object.keys(node), ...Object.keys(payload)])) {
      if (skip.includes(k)) continue
      if (k === this.S.text && this.txt[id]) {
        if (this.txt[id].sd[0] < birth[0]) {
          // the RGA's seed predates this rebirth — void it; the assignment
          // wins even over higher-lamport deltas (they drop on every replica)
          delete this.txt[id]
          if (payload[k] === undefined) delete node[k]
          else node[k] = clone(payload[k])
        }
        // else: the generation outranks the assignment — keep its text
        continue
      }
      const r = this.regs[`${id} ${k}`]
      if (r && regNewer(r, birth)) {
        dbg(id, `assign ${k} KEEP (reg ${JSON.stringify(r)} > birth ${JSON.stringify(birth)})`)
        continue // a newer set beats the assignment
      }
      // String(...) is NOT belt-and-braces: `k` comes from the union of the
      // local node's keys and the payload's, so `payload[k]` is undefined
      // exactly on the property-REMOVAL path two lines below — and
      // JSON.stringify(undefined) is undefined, not "undefined". dbg() builds
      // its argument eagerly, so this threw whether or not anyone was
      // debugging. Third occurrence of this one bug in this file; the other
      // two already carry the same guard.
      dbg(id, `assign ${k} := ${String(JSON.stringify(payload[k])).slice(0, 40)}`)
      if (payload[k] === undefined) delete node[k]
      else node[k] = clone(payload[k])
    }
    this.replayStash(node, id, birth)
  }

  /**
   * Park a to-be-removed node's registered property values: a register newer
   * than an eventual rebirth must win over the rebirth payload, so its value
   * has to survive the removal (replayStash decides at rebirth time).
   */
  private stashNode(node: Record<string, unknown>, id: string) {
    const pref = `${id} `
    for (const rk of Object.keys(this.regs)) {
      if (!rk.startsWith(pref)) continue
      const k = rk.slice(pref.length)
      const r = clone(this.regs[rk])
      const st = (this.stash[id] ??= {})
      // overwrite entries whose register is stale — the current register's
      // value (living on this node) is the authoritative parked value
      if (!(k in st) || cmpReg(st[k].r, r) !== 0)
        st[k] = node[k] === undefined ? { r } : { v: clone(node[k]), r }
    }
  }

  /** replay dead-window values that out-rank a resurrecting ins, then drop the stash */
  private replayStash(node: Record<string, unknown>, id: string, birth: Reg) {
    const st = this.stash[id]
    if (!st) return
    for (const [k, ent] of Object.entries(st)) {
      const r = this.regs[`${id} ${k}`]
      if (!r || !regNewer(r, birth)) continue
      // stale guard: the parked value must belong to the CURRENT register —
      // a newer set that applied elsewhere supersedes it
      if (cmpReg(ent.r, r) !== 0) continue
      // String(): a REMOVAL parks an entry with no `v`, and
      // JSON.stringify(undefined) is undefined — `.slice` on that throws, and
      // dbg's argument is built eagerly whether or not debugging is on. This is
      // the SAME defect fixed at the `set` site above, in the second place it
      // occurs: the fix went where the bug was found rather than everywhere the
      // pattern was, and the rig covered the found site only. Reached whenever a
      // property removal is stashed during a node's dead window and replayed on
      // resurrection.
      dbg(id, `stash-replay ${k} := ${String(JSON.stringify(ent.v)).slice(0, 40)}`)
      if ('v' in ent) node[k] = clone(ent.v)
      else delete node[k]
      if (k === this.S.text) delete this.txt[id]
    }
    delete this.stash[id]
  }

  private drainPending(doc: BentoDoc, id: string) {
    const ps = this.pending[id]
    if (!ps) return
    delete this.pending[id]
    const r: ApplyResult = { changed: false, structure: false }
    for (const p of ps) this.applyEffect(doc, p, r)
  }

  private applyDel(doc: BentoDoc, op: DelOp, res: ApplyResult) {
    const bump = (id: string) => {
      if (!this.tombs[id] || newer(op.l, op.a, this.tombs[id])) this.tombs[id] = [op.l, op.a]
    }
    const removeElement = (key: string) => {
      dbg(key, `removeElement (tomb ${JSON.stringify(this.tombs[key])})`)
      const lb = this.limbo[key]
      if (lb) this.stashNode(lb as unknown as Record<string, unknown>, key)
      delete this.limbo[key]
      // a tombstone kills only generations it out-ranks; an out-ranking gen
      // survives the node's death (pend-on-dead replicas rebuild it on
      // resurrection from their buffered ops — this side keeps it directly)
      const g = this.txt[key]
      if (g && cmpReg(this.tombs[key] ?? [0, ''], g.sd) > 0) delete this.txt[key]
      const s = this.findSlide(doc, keySlide(key))
      const bare = keyEl(key)
      const i = s ? C(this.S, s).findIndex((e) => e.id === bare) : -1
      if (s && i >= 0) {
        this.stashNode(C(this.S, s)[i] as unknown as Record<string, unknown>, key)
        C(this.S, s).splice(i, 1)
      }
    }
    bump(op.id)
    if (op.kind === 'slide') {
      for (const eid of op.cas ?? []) {
        bump(eid)
        // the cascaded element may have been concurrently moved elsewhere —
        // delete-wins removes it wherever it currently lives
        if (this.dead(eid)) removeElement(eid)
      }
      if (this.dead(op.id)) {
        const i = P(this.S, doc).findIndex((s) => s.id === op.id)
        if (i >= 0) {
          const [gone] = P(this.S, doc).splice(i, 1)
          this.stashNode(gone as unknown as Record<string, unknown>, op.id)
          // survivors (concurrently inserted) park in limbo under their key
          for (const el of C(this.S, gone)) {
            const k = elKey(op.id, el.id)
            if (!this.dead(k)) this.limbo[k] = el
          }
        }
      }
    } else if (this.dead(op.id)) {
      removeElement(op.id)
    }
    // a tombstone is a liveness record: buffered ops resolve against it
    this.drainPending(doc, op.id)
    for (const eid of op.cas ?? []) this.drainPending(doc, eid)
    res.changed = true
    res.structure = true
  }

  private applyOrd(doc: BentoDoc, op: OrdOp, res: ApplyResult) {
    const cur = this.pos[op.id]
    if (cur && !newer(op.l, op.a, cur.r)) return
    const p = op.kind === 'slide' ? DOC_NODE : (op.sl ?? cur?.p)
    if (!p) {
      ;(this.pending[op.id] ??= []).push(op)
      return
    }
    this.pos[op.id] = { p, o: op.ord, r: [op.l, op.a] }
    if (this.dead(op.id)) return // moves never resurrect — data may be gone
    if (op.kind === 'element' && !this.findEl(doc, op.id)) {
      ;(this.pending[op.id] ??= []).push(op)
      return
    }
    res.changed = true
    res.structure = true
  }

  private applyTxt(doc: BentoDoc, op: TxtOp, res: ApplyResult) {
    // Text generations: the html REGISTER holds plain-set stamps only; a
    // generation (seed) duels sets AS A UNIT. Void whenever the generation
    // predates a rebirth or a winning set-reset — even for deltas with
    // higher lamports (a delta needs its base; the base was reassigned).
    // txt ops never touch regs, so registers converge by construction.
    const birth = this.births[op.el]
    if (birth && op.sd[0] < birth[0]) {
      dbg(op.el, `txt@${op.l},${op.a} DROP birth ${JSON.stringify(birth)} > sd ${op.sd[0]}`)
      return
    }
    const rr = this.regs[`${op.el} ${this.S.text}`]
    if (rr && setBeatsSeed(rr, op.sd)) {
      dbg(op.el, `txt@${op.l},${op.a} DROP reg ${JSON.stringify(rr)}`)
      return
    }
    // No tokens to add or ids to delete: it can still seed this text (a base, or html it matches), so it
    // waits like any other op. It just never counts as progress (applyTxtToState) or needs an anchor.
    const edits = !!op.del?.length || !!op.ins?.some((g) => g.toks.length)
    if (this.dead(op.el)) {
      // dead is a TRANSIENT local view (a resurrect may be in flight) — pend
      // rather than drop, so survival depends only on converged state
      dbg(op.el, `txt@${op.l},${op.a} PEND dead`)
      ;(this.pending[op.el] ??= []).push(op)
      return
    }
    let st = this.txt[op.el]
    dbg(op.el, `txt@${op.l},${op.a} apply st=${st ? JSON.stringify(st.sd) : 'none'} base=${op.base !== undefined}`)
    const c = st ? cmpReg(op.sd, st.sd) : 1
    if (c > 0) {
      if (op.base === undefined) {
        // seeds are deterministic (lamport + content hash): if our current
        // html IS the seed's base we can rebuild it without the base op
        const node = this.findNode(doc, op.el)
        const html = node && this.S.text in node ? ((node as unknown as Record<string, string>)[this.S.text] as string) : undefined
        if (isStr(html) && contentHash(html) === op.sd[1]) {
          dbg(op.el, `txt@${op.l},${op.a} RECONSTRUCT from html`)
          st = this.txt[op.el] = { sd: clone(op.sd), toks: seedTokens(op.sd, html) }
        } else {
          dbg(op.el, `txt@${op.l},${op.a} PEND`)
          ;(this.pending[op.el] ??= []).push(op) // seed def hasn't arrived
          return
        }
      } else {
        dbg(op.el, `txt@${op.l},${op.a} REBUILD from base`)
        st = this.txt[op.el] = { sd: clone(op.sd), toks: seedTokens(op.sd, op.base) }
      }
      this.drainPending(doc, op.el) // ops that pended awaiting this seed
    } else if (c < 0) {
      return // op against a superseded seed — dropped everywhere
    }
    // same-seed unknown anchor = the anchor's insert is still in flight
    // (cross-actor delivery race) — pend until it lands
    if (edits && op.ins && op.ins.some((g) => g.at !== '^' && !st!.toks.some((t) => t.id === g.at))) {
      dbg(op.el, `txt@${op.l},${op.a} PEND anchor`)
      ;(this.pending[op.el] ??= []).push(op)
      return
    }
    const advanced = applyTxtToState(st!, op)
    const el = this.findNode(doc, op.el)
    // A live generation IS the text, whether or not the key exists here yet.
    // The key is absent when the set that created it has not arrived, or lost
    // to this generation (it was stamped at or below the seed): writing only
    // into an existing key left this copy without the text for good, while
    // copies that took the set first showed it.
    if (el) {
      ;(el as unknown as Record<string, string>)[this.S.text] = materialize(st!)
      res.changed = true
    } else if (!el && edits) {
      ;(this.pending[op.el] ??= []).push(op)
    }
    // this op's tokens may be the anchor a pended op was waiting for —
    // drain only on real progress (a replayed no-op must not re-drain)
    if (advanced) this.drainPending(doc, op.el)
  }

  /** rebuild array orders (and limbo restores) from pos registers */
  private rematerialize(doc: BentoDoc) {
    const ord = (id: string) => (this.pos[id] ? this.pos[id].o : '')
    const cmp = (x: string, y: string) => {
      const a = ord(x)
      const b = ord(y)
      if (a !== b) return a < b ? -1 : 1
      return x < y ? -1 : 1
    }
    P(this.S, doc).sort((s1, s2) => cmp(s1.id, s2.id))
    const slideById = new Map(P(this.S, doc).map((s) => [s.id, s]))
    for (const [key, el] of Object.entries(this.limbo)) {
      const p = this.pos[key]?.p
      if (p && slideById.has(p) && !this.dead(p) && !this.dead(key)) {
        const dest = slideById.get(p)!
        if (!C(this.S, dest).some((e) => e.id === el.id)) C(this.S, dest).push(el)
        else dbg(key, `limbo-restore DROP dup x=${(el as any).x}`)
        delete this.limbo[key]
        this.drainPending(doc, key)
      }
    }
    // elements never relocate across slides (the composite key pins them to
    // one slide for life) — only sort by pos key and dedupe within the slide
    // (a node whose data travelled two routes can transiently duplicate)
    for (const sl of P(this.S, doc)) {
      C(this.S, sl).sort((e1, e2) => cmp(elKey(sl.id, e1.id), elKey(sl.id, e2.id)))
      setC(this.S, sl, C(this.S, sl).filter((e, i) => {
        const dup = i > 0 && e.id === C(this.S, sl)[i - 1].id
        if (dup) dbg(elKey(sl.id, e.id), `remat dedupe DROP x=${(e as any).x}`)
        return !dup
      }))
    }
  }

  /**
   * After a LOCAL diff (re)inserted these slides: elements another copy added
   * to one of them while it was deleted here wait in `limbo`, and only an
   * incoming structural change ran the restore that brings them back. Every
   * other copy runs it when this insert arrives, so run it here too: same
   * parent and duplicate checks as rematerialize, then that slide's order by
   * position key. No op is minted. A limbo entry that is not an element object
   * (saved state is kept raw) is left where it is. Returns whether `doc` changed.
   */
  restoreLimbo(doc: BentoDoc, slideIds: readonly string[]): boolean {
    if (this.S.children === null || !slideIds.length) return false
    const want = new Set(slideIds)
    const slideById = new Map(P(this.S, doc).filter((s) => want.has(s.id)).map((s) => [s.id, s]))
    const touched = new Set<Slide>()
    for (const [key, el] of Object.entries(this.limbo)) {
      if (!isObj(el) || typeof (el as { id?: unknown }).id !== 'string') continue
      const p = this.pos[key]?.p
      if (!p || !slideById.has(p) || this.dead(p) || this.dead(key)) continue
      if (key !== elKey(p, (el as SlideElement).id)) continue
      const dest = slideById.get(p)!
      if (!C(this.S, dest).some((e) => e.id === el.id)) { C(this.S, dest).push(el); touched.add(dest) }
      delete this.limbo[key]
      this.drainPending(doc, key)
    }
    if (!touched.size) return false
    const ord = (id: string) => (this.pos[id] ? this.pos[id].o : '')
    for (const sl of touched) {
      C(this.S, sl).sort((e1, e2) => {
        const a = ord(elKey(sl.id, e1.id))
        const b = ord(elKey(sl.id, e2.id))
        if (a !== b) return a < b ? -1 : 1
        return elKey(sl.id, e1.id) < elKey(sl.id, e2.id) ? -1 : 1
      })
    }
    return true
  }

  // --- state-based merge (snapshots, file forks, catch-up beyond the log) --

  /**
   * Merge a remote (doc, state) snapshot into ours. Register-wise LWW with
   * value adoption from the winning side; liveness max; RGA token union.
   * merge(A←B) then merge(B←A) leaves both sides identical.
   */
  mergeSnapshot(doc: BentoDoc, rdoc: BentoDoc, rstate: SyncStateJSON): ApplyResult {
    const res: ApplyResult = { changed: false, structure: false }
    if (rstate.v !== SYNC_V) return res // pre-v2 snapshot: bare-id keys, unusable
    // A snapshot whose state or doc carries a prototype-shaped key anywhere is
    // refused whole: its ids/keys feed pos, births, regs, stash and doc writes,
    // and no honest peer ever produces one. Catch-up still arrives via ops.
    // Each part counts depth so that a value sits one level down, as in a `set`: one an
    // op may carry passes here too, and still does once it moves (stash, limbo, a slide).
    const all: unknown = isObj(rdoc) && P(this.S, rdoc)
    if (!Array.isArray(all)) return res
    const own = all.map((s) => (isObj(s) && this.S.children ? { ...s, [this.S.children]: 0 } : s))
    const kids = all.map((s) => isObj(s) && C(this.S, s as Slide))
    if (hasProtoKey({ ...rstate, stash: 0, limbo: 0, txt: 0 }) || hasProtoKey({ ...rdoc, [this.S.parents]: 0 }, -1) ||
      hasProtoKey([rstate.limbo, rstate.txt, own], -2) || hasProtoKey([rstate.stash, kids], -3)) return res
    const good = this.goodSnapshot(rdoc, rstate)
    if (!good) return res // before vv moves, so nothing counts as seen
    ;[rdoc, rstate] = good
    // Our clock also passes every accepted stamp up to CLOCK_FREE, so our next edit
    // is newer. (An honest snapshot's clock covers them.) One further ahead must
    // not: it stays in every later snapshot and would push us on at each merge.
    if (isClock(rstate.lamport)) this.witness(rstate.lamport)
    for (const r of [...[rstate.births, rstate.tombs, rstate.regs].flatMap((m) => Object.values(m)),
      ...Object.values(rstate.pos).map((e) => e.r), ...Object.values(rstate.txt ?? {}).map((t) => t.sd)])
      if (r[0] <= CLOCK_FREE) this.witness(r[0])
    // a number counts as here when either side has its edit
    const rlack = goodLack(rstate.lack), late: Op[] = []
    for (const [a, ns] of Object.entries(this.lacks)) {
      const theirs = new Set(rlack[a])
      for (const n of ns) if (n <= (rstate.vv?.[a] ?? 0) && !theirs.has(n)) { ns.delete(n); res.changed = true }
    }
    for (const [a, s] of Object.entries(rstate.vv ?? {})) {
      if ((this.vv[a] ?? 0) < s) {
        const news = a === this.actor || protoName(a) ? [] : (rlack[a] ?? []).filter((n) => n > (this.vv[a] ?? 0) && n <= s)
        if (news.length) {
          const set = (this.lacks[a] ??= new Set())
          for (const n of news) set.add(n)
          late.push(...(this.gap[a] ?? []).filter((o) => set.has(o.s))) // waited here for a number before it
        }
        this.vv[a] = s
        if (a === this.actor) this.seq = s
        this.gap[a] = (this.gap[a] ?? []).filter((o) => o.s > s)
        res.changed = true
      }
    }
    // liveness records (order matters: births before tombs use of dead())
    const rebirths: string[] = []
    for (const [id, r] of Object.entries(rstate.births ?? {})) {
      if (!this.births[id] || regNewer(r, this.births[id])) {
        this.births[id] = clone(r)
        rebirths.push(id) // remote saw a newer whole-node assignment
      }
    }
    for (const [id, r] of Object.entries(rstate.tombs ?? {})) {
      if (!this.tombs[id] || regNewer(r, this.tombs[id])) {
        this.tombs[id] = clone(r)
        if (this.dead(id)) {
          const g = this.txt[id]
          if (g && cmpReg(r, g.sd) > 0) delete this.txt[id]
          const lb = this.limbo[id]
          if (lb) this.stashNode(lb as unknown as Record<string, unknown>, id)
          delete this.limbo[id]
        }
        res.changed = true
      }
    }
    // pos registers
    for (const [id, rp] of Object.entries(rstate.pos ?? {})) {
      const cur = this.pos[id]
      if (!cur || regNewer(rp.r, cur.r)) {
        this.pos[id] = clone(rp)
        res.changed = true
        res.structure = true
      }
    }
    // drop nodes that are dead under merged liveness
    for (let i = P(this.S, doc).length - 1; i >= 0; i--) {
      const sl = P(this.S, doc)[i]
      if (this.dead(sl.id)) {
        P(this.S, doc).splice(i, 1)
        this.stashNode(sl as unknown as Record<string, unknown>, sl.id)
        for (const el of C(this.S, sl)) {
          const k = elKey(sl.id, el.id)
          if (!this.dead(k)) this.limbo[k] = el
          else this.stashNode(el as unknown as Record<string, unknown>, k)
        }
        res.structure = true
        res.changed = true
      } else {
        for (let j = C(this.S, sl).length - 1; j >= 0; j--) {
          const k = elKey(sl.id, C(this.S, sl)[j].id)
          if (this.dead(k)) {
            this.stashNode(C(this.S, sl)[j] as unknown as Record<string, unknown>, k)
            C(this.S, sl).splice(j, 1)
            res.structure = true
            res.changed = true
          }
        }
      }
    }
    for (const id of Object.keys(this.limbo)) {
      if (this.dead(id)) {
        this.stashNode(this.limbo[id] as unknown as Record<string, unknown>, id)
        delete this.limbo[id]
      }
    }
    // adopt remote nodes we don't have (slides first, then elements, both
    // keyed composite; remote limbo nodes count — they're invisible but
    // their data is real)
    const rEls = new Map<string, SlideElement>()
    P(this.S, rdoc).forEach((s) => C(this.S, s).forEach((e) => rEls.set(elKey(s.id, e.id), e)))
    for (const [key, el] of Object.entries(rstate.limbo ?? {})) if (!rEls.has(key)) rEls.set(key, el)
    for (const sl of P(this.S, rdoc)) {
      if (this.dead(sl.id) || this.findSlide(doc, sl.id)) continue
      const copy = clone(sl)
      setC(this.S, copy, C(this.S, copy)
        .filter((e) => !this.dead(elKey(sl.id, e.id)))
        .map((e) => {
          const lb = this.limbo[elKey(sl.id, e.id)]
          if (lb) {
            delete this.limbo[elKey(sl.id, e.id)]
            return lb
          }
          return e
        }))
      P(this.S, doc).push(copy)
      res.changed = true
      res.structure = true
    }
    for (const [key, el] of rEls) {
      if (this.dead(key) || this.findEl(doc, key)) continue
      const p = this.pos[key]?.p
      const host = p ? this.findSlide(doc, p) : undefined
      if (host && !this.dead(host.id)) C(this.S, host).push(clone(el))
      else this.limbo[key] = clone(el)
      res.changed = true
      res.structure = true
    }
    // property registers: the winning side's value lives in its doc
    const rSlides = new Map(P(this.S, rdoc).map((s) => [s.id, s]))
    const rNode = (id: string): Record<string, unknown> | undefined =>
      id === DOC_NODE
        ? (rdoc as unknown as Record<string, unknown>)
        : ((rSlides.get(id) ?? rEls.get(id)) as unknown as Record<string, unknown> | undefined)
    const lNode = (id: string): Record<string, unknown> | undefined =>
      id === DOC_NODE
        ? (doc as unknown as Record<string, unknown>)
        : ((this.findSlide(doc, id) ?? this.findEl(doc, id)) as unknown as
            | Record<string, unknown>
            | undefined)
    // whole-node assignments the remote saw and we didn't: their node value
    // supersedes our properties whose registers are older than the birth
    for (const id of rebirths) {
      if (id === DOC_NODE || this.dead(id)) continue
      const src = rNode(id)
      const dst = lNode(id)
      if (!src || !dst) continue
      const isSlide = rSlides.has(id) || !!this.findSlide(doc, id)
      this.assignNode(dst, src, id, this.births[id], isSlide ? this.S.children === null ? ['id'] : ['id', this.S.children] : ['id'])
      res.changed = true
      if (isSlide) res.structure = true
    }
    const lacked: [string, string][] = [], unused: [string, string][] = []
    for (const [rk, rr] of Object.entries(rstate.regs ?? {})) {
      const sp = rk.indexOf(' ')
      const nodeId = rk.slice(0, sp)
      const key = rk.slice(sp + 1)
      // The snapshot path writes doc fields too, so it obeys the same receive
      // rule as applySet: a key this peer knows as non-content never lands.
      if (nodeId === DOC_NODE && this.ignoreInboundDocKey(this.docField(key))) continue
      if (!regNewer(rr, this.regs[rk])) {
        // a picture only the other still has: this file was saved while nothing named it
        const mk = nodeId === DOC_NODE ? this.mapKey(key) : undefined
        if (mk && (mk[0] === 'assets' || mk[0] === 'blobs')) lacked.push(mk)
        // the same value, and only they know what it replaced: a copy on an older version left that out on its way here
        const own = this.regs[rk], same = soundReg(rr)
        if (own && !own[2] && same[2] && !cmpReg(own, same)) this.regs[rk] = same
        continue
      }
      this.regs[rk] = soundReg(rr) // registers advance even for dead nodes
      if (nodeId !== DOC_NODE) {
        const b = this.births[nodeId]
        if (b && !regNewer(rr, b)) continue // superseded by a whole-node assignment
      }
      if (nodeId !== DOC_NODE && this.dead(nodeId)) {
        // park the winning value for a potential resurrection
        const src = rNode(nodeId)
        const rstash = rstate.stash?.[nodeId]?.[key]
        // (a value taken out there is parked as taken out: back again, the node must not have it)
        if (src) (this.stash[nodeId] ??= {})[key] = src[key] === undefined ? { r: clone(rr) } : { v: clone(src[key]), r: clone(rr) }
        else if (isStamp(rstash?.r)) (this.stash[nodeId] ??= {})[key] = clone(rstash)
        continue
      }
      // deleted there and back here: what was written since it was put back is parked there
      const parked = rstate.stash?.[nodeId]?.[key]
      const src = rNode(nodeId) ?? (isStamp(parked?.r) && !cmpReg(parked.r, rr) ? { [key]: parked.v } as unknown as ReturnType<typeof rNode> : undefined)
      const dst = lNode(nodeId)
      if (!src || !dst) continue
      if (key === this.S.text) {
        const gen = this.txt[nodeId]
        if (gen && !setBeatsSeed(rr, gen.sd)) continue // generation outranks the set
        if (gen) delete this.txt[nodeId]
      }
      const mk = nodeId === DOC_NODE ? this.mapKey(key) : undefined
      if (mk) {
        const [field, ak] = mk
        const rm = ((rdoc as unknown as Record<string, Record<string, unknown>>)[field] ?? {})
        const lm = ((doc as unknown as Record<string, Record<string, unknown>>)[field] ??= {})
        if (rm[ak] !== undefined) lm[ak] = clone(rm[ak])
        // Newer there, and no value: deleted, or left out of their file as nothing there used
        // it. If something here does, it stays (below).
        else if (field === 'assets' || field === 'blobs') unused.push([field, ak])
        else delete lm[ak]
      } else if (src[key] === undefined) delete dst[key]
      else dst[key] = clone(src[key])
      res.changed = true
      if (nodeId === DOC_NODE || rSlides.has(nodeId)) res.structure = true
    }
    // text RGA union (generations void when out-ranked by births or sets)
    for (const el of Object.keys(this.txt)) {
      const b = this.births[el]
      const rr = this.regs[`${el} ${this.S.text}`]
      if ((b && this.txt[el].sd[0] < b[0]) || (rr && setBeatsSeed(rr, this.txt[el].sd)))
        delete this.txt[el]
    }
    for (const [el, rt] of Object.entries(rstate.txt ?? {})) {
      if (this.dead(el)) continue
      const b = this.births[el]
      if (b && rt.sd[0] < b[0]) continue
      const rr = this.regs[`${el} ${this.S.text}`]
      if (rr && setBeatsSeed(rr, rt.sd)) continue
      const lt = this.txt[el]
      const c = lt ? cmpReg(rt.sd, lt.sd) : 1
      if (c > 0) this.txt[el] = clone(rt)
      else if (c === 0) mergeToks(lt!, rt)
      else continue
      const node = this.findNode(doc, el)
      if (node) (node as unknown as Record<string, string>)[this.S.text] = materialize(this.txt[el]) // key or not, as in applyTxt
      res.changed = true
    }
    // text that reached this copy before its node did, and that the other has not seen
    for (const el of Object.keys(this.txt)) if (!rstate.txt?.[el] && !this.dead(el) && this.showText(doc, el)) res.changed = true
    for (const op of late) this.applyOne(doc, op, res)
    for (const a of this.gappedActors) this.closeGap(doc, a, res)
    // edits that were waiting for something this brought: nobody sends them again, as they count as seen
    for (const id of Object.keys(this.pending)) if (!this.dead(id) && this.findNode(doc, id)) { this.drainPending(doc, id); res.changed = true }
    if (res.structure) this.rematerialize(doc)
    if (lacked.length || unused.length) {
      const inUse = assetsInUse(doc as never, this.S.skipDoc, this.S.parents)
      for (const [field, k] of unused) if (!inUse.has(k)) delete (doc as unknown as Record<string, Record<string, unknown> | undefined>)[field]?.[k]
      for (const [field, k] of lacked) {
        const theirs = (rdoc as unknown as Record<string, Record<string, unknown>>)[field]
        if (hasAsset(doc as never, k) || !inUse.has(k) || !theirs || !Object.hasOwn(theirs, k)) continue
        ;((doc as unknown as Record<string, Record<string, unknown>>)[field] ??= {})[k] = clone(theirs[k])
        res.changed = true
      }
    }
    return res
  }

  /**
   * The picture under `key` once more, as edits like any other: for a copy that knows of it
   * and does not have it. A large one goes as the reference to where its bytes are kept;
   * none yet: nothing, the session makes one.
   */
  resendAsset(doc: BentoDoc, key: string): Op[] {
    const out: Op[] = []
    const { assets, blobs } = doc as unknown as { assets?: Record<string, unknown>; blobs?: Record<string, BlobRef> }
    const ref = blobs?.[key], bytes = assets?.[key], small = typeof bytes === 'string' && bytes.length <= BLOB_INLINE_MAX
    // Beside a reference, bytes in the document may be from before it (a compression that was
    // taken back): then they have another size. If they are the ones, they go: what a
    // reference points to may be gone from the relay.
    const [field, v] = small && (!ref || dataSize(bytes) === ref.size) ? ['assets', bytes] : ['blobs', ref]
    // (without what it stands on: the same picture once more, no words anybody could miss)
    if (v !== undefined) out.push(this.put({}, `${field}.${key}`, v))
    return out
  }

  /** ops from our log that this version vector is missing (peer catch-up) */
  missingFor(log: Op[], vv: Record<string, number>, lack?: Lack): Op[] {
    const no = lackSets(lack)
    return log.filter((o) => o.s > (vv[o.a] ?? 0) || no[o.a]?.has(o.s))
  }
}

/** What a peer says it lacks: junk out. */
export const goodLack = (l: unknown): Lack => pick(isObj(l) ? l as Lack : {}, (a, ns) => !protoName(a) && Array.isArray(ns) && ns.every((n) => Number.isSafeInteger(n) && n > 0))
export const lackSets = (l: unknown): Record<string, Set<number> | undefined> =>
  // no prototype: it is asked for any author in the log, and one can be called "constructor"
  Object.assign(Object.create(null), Object.fromEntries(Object.entries(goodLack(l)).map(([a, ns]) => [a, new Set(ns)])))

const cmpReg = (x: Reg, y: Reg): number => x[0] - y[0] || (x[1] < y[1] ? -1 : x[1] > y[1] ? 1 : 0)

/**
 * Does a whole-value set of a text key, stamped `set`, out-rank the text
 * generation seeded at `sd`? Only a set at a HIGHER lamport does: a seed
 * out-ranks the register it was derived from.
 *
 * Not cmpReg. A seed is [max(register, birth) lamport, contentHash], minted
 * from the very register it then duels, so their lamports are equal and
 * cmpReg fell through to comparing 'h…' with the setter's actor id. The
 * replica that minted the seed never asks (diffText applies its own op), so
 * whenever the setter's id sorted above 'h' — about half of all actors —
 * every other replica dropped the edits the minter kept: permanent, silent
 * divergence. Comparing lamports alone matches the birth rule beside it
 * (`sd[0] < birth[0]` voids) and is what the minter already assumed. See
 * DECISIONS "a text seed out-ranks the register it was derived from".
 */
const setBeatsSeed = (set: Reg, sd: Reg): boolean => set[0] > sd[0]

/** FNV-1a — deterministic content hash for RGA seed identity */
export function contentHash(s: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return 'h' + (h >>> 0).toString(36)
}

// ---------------------------------------------------------------------------
// text RGA internals
// ---------------------------------------------------------------------------

/** html → tokens: tags and entities are atomic, everything else per-char */
export function tokenize(html: string): string[] {
  const out: string[] = []
  let i = 0
  while (i < html.length) {
    const c = html[i]
    if (c === '<') {
      const j = html.indexOf('>', i)
      if (j >= 0) {
        out.push(html.slice(i, j + 1))
        i = j + 1
        continue
      }
    }
    if (c === '&') {
      const j = html.indexOf(';', i)
      if (j >= 0 && j - i <= 10) {
        out.push(html.slice(i, j + 1))
        i = j + 1
        continue
      }
    }
    out.push(c)
    i++
  }
  return out
}

function seedTokens(sd: Reg, html: string): TxtTok[] {
  return tokenize(html).map((t, i) => ({ id: `s${sd[0]}.${sd[1]}.${i}`, t }))
}

export function materialize(st: TxtState): string {
  let out = ''
  for (const t of st.toks) if (!t.d) out += t.t
  return out
}

/**
 * What was deleted leaves its identity behind, never its content: the two parts of a
 * state that may hold any, without it.
 *   - A deleted letter keeps its id, which is where a copy that has not heard of the
 *     delete anchors what it typed, and loses the letter: nothing reads that again.
 *     In place, as it is true of the engine too.
 *   - A deleted node's parked values go when the delete is newer than they are. One is
 *     only ever replayed by a re-insert older than it (replayStash), and a re-insert
 *     older than the delete does not bring the node back. A value newer than the
 *     delete stays: it was set by someone who had not heard of it.
 *   - So does the text of a deleted node, by the same rule: a delete ends the texts
 *     that began before it (applyDel, mergeSnapshot).
 */
export function withoutDeleted({ txt: all = {}, stash = {}, tombs = {}, births = {} }: Partial<Pick<SyncStateJSON, 'txt' | 'stash' | 'tombs' | 'births'>>) {
  const ended = ([id, st]: [string, TxtState]) => {
    const tomb = tombs[id], born = births[id]
    return isStamp(tomb) && isStamp(st?.sd) && cmpReg(tomb, st.sd) > 0 && !(isStamp(born) && cmpReg(born, tomb) > 0)
  }
  const txt = Object.fromEntries(Object.entries(all).filter((e) => !ended(e)))
  for (const st of Object.values(txt)) for (const t of st?.toks ?? []) if (t.d && t.t) t.t = ''
  const kept: SyncStateJSON['stash'] = {}
  for (const [id, vals] of Object.entries(stash)) {
    const tomb = tombs[id]
    if (!isStamp(tomb)) { kept[id] = vals; continue }
    const left = Object.entries(vals ?? {}).filter(([, e]) => isStamp(e?.r) && cmpReg(e.r, tomb) > 0)
    if (left.length) kept[id] = Object.fromEntries(left)
  }
  return { txt, stash: kept }
}

/** (lamport, actor, i) comparison for token ids `<l>.<a>.<i>` / `s<l>.<a>.<i>` */
function tokCmp(x: string, y: string): number {
  const px = x.split('.')
  const py = y.split('.')
  const lx = parseInt(px[0].replace(/^s/, ''), 10)
  const ly = parseInt(py[0].replace(/^s/, ''), 10)
  if (lx !== ly) return lx - ly
  if (px[1] !== py[1]) return px[1] < py[1] ? -1 : 1
  return parseInt(px[2], 10) - parseInt(py[2], 10)
}

/** Is the place `at` inside a character that is two tokens (an emoji)? */
const inside = (t: string[], at: number): boolean => at > 0 && at < t.length && /^[\ud800-\udbff]$/.test(t[at - 1]) && /^[\udc00-\udfff]$/.test(t[at])

/** What is in both, in order: runs of [from in a, from in b, length]. Myers' greedy diff: its cost grows with
 *  the number of changes, not with the length of what stays. Nothing for a change of more than MOST tokens:
 *  that one goes as a whole, as every change did. */
const MOST = 1000
function keptRuns(a: string[], b: string[]): Array<[number, number, number]> {
  const n = a.length, m = b.length
  if (!n || !m || Math.abs(n - m) > MOST) return []
  const mid = MOST + 1, far = new Int32Array(2 * MOST + 3) // by diagonal x - y: how far in `a` one gets with d changes
  const was: Int32Array[] = [] // the same before each round, from diagonal -d - 1 on
  const down = (v: Int32Array, at: number, k: number, d: number) => k === -d || (k !== d && v[at + k - 1] < v[at + k + 1])
  let done = false
  for (let d = 0; !done && d <= MOST; d++) {
    was.push(far.slice(mid - d - 1, mid + d + 2))
    for (let k = -d; k <= d; k += 2) {
      let x = down(far, mid, k, d) ? far[mid + k + 1] : far[mid + k - 1] + 1
      while (x < n && x - k < m && a[x] === b[x - k]) x++
      far[mid + k] = x
      if (x >= n && x - k >= m) { done = true; break }
    }
  }
  if (!done) return []
  const out: Array<[number, number, number]> = []
  for (let d = was.length - 1, x = n, y = m; d >= 0; d--) {
    const k = x - y, v = was[d], from = down(v, d + 1, k, d) ? k + 1 : k - 1
    const px = d ? v[d + 1 + from] : 0, start = d ? (from > k ? px : px + 1) : 0 // where the run that ends at x began
    if (x > start) out.unshift([start, start - k, x - start])
    x = px
    y = px - from
  }
  // Two different words, or sentences, share letters by chance. Kept, they would mix what one person wrote with
  // what another does there at the same time. So a stretch counts as kept only if it is long enough beside the
  // changes on both sides of it, what fell away between them included: two thirds of the larger one.
  const runs = out.map(([x, y, len]): [number, number, number] => {
    const cut = +inside(a, x) // (never half a character)
    return [x + cut, y + cut, len - cut - +inside(a, x + len)]
  }).filter((r) => r[2] > 0)
  const change = (r: number) => { // what changed before run r
    const [x, y, len] = r ? runs[r - 1] : [0, 0, 0], [x2, y2] = runs[r] ?? [n, m]
    return Math.max(x2 - x, y2 - y) - len
  }
  for (let r = 0; r < runs.length;) {
    if (runs[r][2] * 1.5 >= Math.max(change(r), change(r + 1))) { r++; continue }
    runs.splice(r, 1)
    if (r) r-- // the one before has a larger change after it now
  }
  // Each run is one more op, and every copy goes through the whole text for each.
  const kept = runs.reduce((sum, r) => sum + r[2], 0)
  return runs.length <= 16 || (runs.length <= 100 && kept > runs.length * 40) ? runs : []
}

function applyTxtToState(st: TxtState, op: TxtOp): boolean {
  let changed = false
  if (op.del) {
    const dead = new Set(op.del)
    for (const t of st.toks)
      if (dead.has(t.id)) {
        if (!t.d) changed = true
        t.d = 1
        dead.delete(t.id)
      }
    // deletes can overtake their token's insert (cross-actor) — park them
    if (dead.size) {
      const before = (st.pd ?? []).length
      st.pd = [...new Set([...(st.pd ?? []), ...dead])].sort()
      if (st.pd.length !== before) changed = true
    }
  }
  for (const grp of op.ins ?? []) {
    let idx = 0
    if (!grp.toks.length) continue // adds nothing: never progress
    if (grp.at !== '^') {
      idx = st.toks.findIndex((t) => t.id === grp.at) + 1
      if (idx === 0) continue // anchor unknown (older-seed remnant) — drop
    }
    if (st.toks.some((t) => t.id === `${op.l}.${op.a}.0`)) continue // replayed
    changed = true
    const newId = `${op.l}.${op.a}.0`
    // RGA skip rule: pass over tokens with a greater id (concurrent inserts
    // at one anchor order newest-first; causality guarantees descendants
    // carry higher lamports than their anchors)
    while (idx < st.toks.length && tokCmp(st.toks[idx].id, newId) > 0) idx++
    const toks: TxtTok[] = grp.toks.map((t, i) => ({ id: `${op.l}.${op.a}.${i}`, t }))
    // NOT splice(idx, 0, ...toks): tokenize is per-character, so a large text
    // element is hundreds of thousands of tokens, and spreading them as call
    // ARGUMENTS overflows the stack (~200KB of text was enough). That threw
    // inside diff(), so session.flush() failed and NOTHING synced for the rest
    // of the session — not just the oversized element. Splice in place without
    // a spread instead; cost is one array copy.
    st.toks = idx === st.toks.length
      ? st.toks.concat(toks)
      : st.toks.slice(0, idx).concat(toks, st.toks.slice(idx))
    if (st.pd?.length) {
      const pend = new Set(st.pd)
      for (const t of toks)
        if (pend.has(t.id)) {
          t.d = 1
          pend.delete(t.id)
        }
      if (pend.size) st.pd = [...pend].sort()
      else delete st.pd
    }
  }
  return changed
}

/** same-seed token union for snapshot merges */
function mergeToks(dst: TxtState, src: TxtState) {
  const have = new Map(dst.toks.map((t, i) => [t.id, i]))
  for (let i = 0; i < src.toks.length; i++) {
    const t = src.toks[i]
    const at = have.get(t.id)
    if (at !== undefined) {
      if (t.d) dst.toks[at].d = 1
      continue
    }
    // insert after the nearest preceding src token we do have (RGA order)
    let anchorIdx = -1
    for (let k = i - 1; k >= 0; k--) {
      const a = have.get(src.toks[k].id)
      if (a !== undefined) {
        anchorIdx = a
        break
      }
    }
    let idx = anchorIdx + 1
    while (idx < dst.toks.length && tokCmp(dst.toks[idx].id, t.id) > 0) idx++
    dst.toks.splice(idx, 0, { ...t })
    have.clear()
    dst.toks.forEach((x, j) => have.set(x.id, j))
  }
  // union pending deletes, resolving any that now have their token
  const pend = new Set([...(dst.pd ?? []), ...(src.pd ?? [])])
  if (pend.size) {
    for (const t of dst.toks)
      if (pend.has(t.id)) {
        t.d = 1
        pend.delete(t.id)
      }
  }
  if (pend.size) dst.pd = [...pend].sort()
  else delete dst.pd
}

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

/** indices of a longest strictly-increasing subsequence */
function longestIncreasing(keys: string[]): number[] {
  const tails: number[] = []
  const prev = new Array<number>(keys.length).fill(-1)
  for (let i = 0; i < keys.length; i++) {
    let lo = 0
    let hi = tails.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (keys[tails[mid]] < keys[i]) lo = mid + 1
      else hi = mid
    }
    if (lo > 0) prev[i] = tails[lo - 1]
    tails[lo] = i
  }
  const out: number[] = []
  let k = tails.length ? tails[tails.length - 1] : -1
  while (k >= 0) {
    out.push(k)
    k = prev[k]
  }
  return out.reverse()
}
