// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Live presence — the PURE half: what a peer's selection looks like on the
// wire, how everything a peer sends is checked before it is believed, and when
// an arrival or departure is worth saying. No DOM, no store, so
// scripts/test-dash-presence.ts drives all of it in node.
//
// WHAT A PEER SAYS ABOUT WHERE IT IS. `PresenceInfo` (session.ts) already
// carried {name, color, sheet}. `sel` is new and OPTIONAL: a peer built before
// it exists sends none and draws nothing, and an older peer receiving one
// spreads it into its peer map and never reads it. Nothing here is ever written
// into the document or minted as an op — presence is view state, and a
// selection in the FILE would make every click a save (docs/dash-collab.md).
//
// TWO SHAPES, because the two sheet kinds have different notions of "a cell":
//
//   {k:'cv', r, c, r0, c0, r1, c1}         a spreadsheet: A1 positions,
//                                          0-based, cursor + range corners
//   {k:'tb', rid, col, rid0, col0, rid1, col1}   a dataset: ROW IDS and COLUMN
//                                          IDS, never positions
//
// A dataset is sorted and filtered PER READER (`store.order` is view state), so
// "row 7" on your screen is a different record on mine. A rid is the record's
// identity in the file (rowcol.ts: minted once, never reused) and a column id
// survives hides and reorders, so a peer's cursor lands on the same RECORD in
// every view. The range is sent as its two corner records; a receiver sorted
// differently draws the box between where those two records sit in ITS view —
// the honest reading of "the rows between these two", which is all a range in
// a re-ordered view can mean.
//
// EVERYTHING RECEIVED IS HOSTILE (docs/PLATFORM.md: a peer is untrusted input).
// `cleanPresence` is the one gate: numbers finite, integral and inside the
// sheet's address space, ids bounded strings, the colour a hex value or the
// sender's derived colour, the name bounded and drawn only with textContent.
// A malformed `sel` is DROPPED (the peer still shows, without a box); a frame
// that is not an object at all is refused whole.

/** Excel's grid: 1,048,576 rows × 16,384 columns (XFD). grid.ts says the same. */
export const MAX_ROW = 1_048_576
export const MAX_COL = 16_384
/** names longer than this are cut — a flag over a cell is not a paragraph */
export const MAX_NAME = 48
/** sheet and column ids are short slugs; anything longer is not one of ours */
export const MAX_ID = 128
/** a public key in base64url, with room — longer is not a key */
export const MAX_PUB = 512

export interface CanvasSel { k: 'cv'; r: number; c: number; r0: number; c0: number; r1: number; c1: number }
export interface TableSel { k: 'tb'; rid: number; col: string; rid0: number; col0: string; rid1: number; col1: string }
export type PresenceSel = CanvasSel | TableSel

export interface CleanPresence {
  name: string
  color: string
  sheet: string
  pub?: string
  role?: 'owner' | 'editor' | 'viewer'
  unnamed?: true
  sel?: PresenceSel
}

const PEER_COLORS = ['#FF9E8A', '#8FA3BF', '#7FC8A9', '#E8C468', '#C792EA', '#6AB7D6', '#E88AB0', '#A9C77F']

/** A colour derived from the actor id — what a peer whose colour we refuse gets. */
export function actorColor(actor: string): string {
  let h = 0
  for (let i = 0; i < actor.length; i++) h = (h * 31 + actor.charCodeAt(i)) >>> 0
  return PEER_COLORS[h % PEER_COLORS.length]
}

/**
 * A presence colour is a HEX value and nothing else. Stricter than color.ts's
 * `safeColor` on purpose: our own session only ever sends `#RRGGBB`, so a
 * `var(--x)`, a name or an `hsl()` arriving here is not one of ours, and it is
 * written into an inline style.
 */
export function presenceColor(v: unknown): string | null {
  return typeof v === 'string' && /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(v) ? v : null
}

/** A display name: a string, control characters out, trimmed, bounded. */
export function presenceName(v: unknown): string {
  if (typeof v !== 'string') return ''
  // eslint-disable-next-line no-control-regex
  const s = v.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, '').trim()
  return [...s].slice(0, MAX_NAME).join('')
}

const isId = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= MAX_ID
const inRange = (v: unknown, max: number): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < max
/** rids are minted per-actor blocks (model.ts) — any safe non-negative integer */
const isRid = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0

/** A selection from the wire, or null. Unknown keys are not carried. */
export function cleanSel(v: unknown): PresenceSel | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null
  const o = v as Record<string, unknown>
  if (o.k === 'cv') {
    const rs = [o.r, o.r0, o.r1], cs = [o.c, o.c0, o.c1]
    if (!rs.every((x) => inRange(x, MAX_ROW)) || !cs.every((x) => inRange(x, MAX_COL))) return null
    return { k: 'cv', r: o.r as number, c: o.c as number, r0: o.r0 as number, c0: o.c0 as number, r1: o.r1 as number, c1: o.c1 as number }
  }
  if (o.k === 'tb') {
    if (![o.rid, o.rid0, o.rid1].every(isRid) || ![o.col, o.col0, o.col1].every(isId)) return null
    return {
      k: 'tb', rid: o.rid as number, col: o.col as string,
      rid0: o.rid0 as number, col0: o.col0 as string, rid1: o.rid1 as number, col1: o.col1 as string,
    }
  }
  return null
}

/**
 * The one gate for a peer's presence. `actor` is the frame's sender, used for
 * the fallback colour. Returns null when the payload is not a presence at all.
 */
export function cleanPresence(actor: string, v: unknown): CleanPresence | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null
  const o = v as Record<string, unknown>
  const out: CleanPresence = {
    name: presenceName(o.name),
    color: presenceColor(o.color) ?? actorColor(actor),
    sheet: isId(o.sheet) ? o.sheet : '',
  }
  if (typeof o.pub === 'string' && o.pub.length <= MAX_PUB && /^[A-Za-z0-9_\-+/=]+$/.test(o.pub)) out.pub = o.pub
  if (o.role === 'owner' || o.role === 'editor' || o.role === 'viewer') out.role = o.role
  if (o.unnamed === true) out.unnamed = true
  const sel = cleanSel(o.sel)
  if (sel) out.sel = sel
  return out
}

/** A sender id we will key a map by: a short printable token. */
export const isActor = (v: unknown): v is string =>
  typeof v === 'string' && v.length > 0 && v.length <= 64 && /^[A-Za-z0-9_-]+$/.test(v)

/** Same selection? (the sender's dedupe: a repaint is not a move) */
export function sameSel(a: PresenceSel | null | undefined, b: PresenceSel | null | undefined): boolean {
  if (!a || !b) return !a && !b
  return JSON.stringify(a) === JSON.stringify(b)
}

/**
 * A leading + trailing throttle: the first move goes out at once, and the last
 * move of a burst always goes out — a drag across fifty cells sends a handful
 * of frames and never ends on a stale one. Injected clock for the rig.
 */
export function throttle(
  fn: () => void, ms: number,
  timer: { set: (f: () => void, ms: number) => unknown; clear: (id: unknown) => void; now: () => number } = {
    set: (f, ms2) => setTimeout(f, ms2), clear: (id) => clearTimeout(id as ReturnType<typeof setTimeout>), now: () => Date.now(),
  },
): () => void {
  let last = -Infinity
  let pending: unknown = null
  return () => {
    const t = timer.now()
    if (t - last >= ms) {
      if (pending !== null) { timer.clear(pending); pending = null }
      last = t
      fn()
      return
    }
    if (pending !== null) return
    pending = timer.set(() => { pending = null; last = timer.now(); fn() }, ms - (t - last))
  }
}

// --- join / leave, said once per real arrival --------------------------------
//
// SLIDES' RULE (slides/src/editor/presencetoasts.ts), carried here because
// dash's session has the same heartbeat and the same TTL sweep: a hidden tab
// beats late, is dropped, and comes back on the next beat. Without a grace the
// room heard "Ana left … Ana joined" once a minute while Ana did nothing. So a
// departure is said only after it has LASTED, a return inside the grace is
// silent, and a return soon after being seen is a flap, not an arrival.

export interface PresencePeer { actor: string; name: string }

export interface PresenceToastOpts {
  toast: (kind: 'joined' | 'left', name: string) => void
  leaveGraceMs?: number
  rejoinQuietMs?: number
  maxRoom?: number
  now?: () => number
  setTimer?: (fn: () => void, ms: number) => unknown
  clearTimer?: (id: unknown) => void
}

export class PresenceToasts {
  private known = new Map<string, string>()
  private lastSeen = new Map<string, number>()
  private pendingLeave = new Map<string, unknown>()
  private readonly opts: PresenceToastOpts
  private readonly grace: number
  private readonly quiet: number
  private readonly maxRoom: number
  private readonly now: () => number
  private readonly setTimer: (fn: () => void, ms: number) => unknown
  private readonly clearTimer: (id: unknown) => void

  constructor(opts: PresenceToastOpts) {
    this.opts = opts
    this.grace = opts.leaveGraceMs ?? 45_000
    this.quiet = opts.rejoinQuietMs ?? 5 * 60_000
    this.maxRoom = opts.maxRoom ?? 8
    this.now = opts.now ?? (() => Date.now())
    this.setTimer = opts.setTimer ?? ((fn, ms) => setTimeout(fn, ms))
    this.clearTimer = opts.clearTimer ?? ((id) => clearTimeout(id as ReturnType<typeof setTimeout>))
  }

  /** The room as it is now. Call on every presence change. */
  update(peers: PresencePeer[]): void {
    const t = this.now()
    const now = new Map(peers.map((p) => [p.actor, p.name]))
    const quietRoom = now.size > this.maxRoom || this.known.size > this.maxRoom
    for (const [actor, name] of now) {
      const pending = this.pendingLeave.get(actor)
      if (pending !== undefined) {
        this.clearTimer(pending)
        this.pendingLeave.delete(actor)
      } else if (!this.known.has(actor)) {
        const seen = this.lastSeen.get(actor)
        const flap = seen !== undefined && t - seen < this.quiet
        if (!flap && !quietRoom) this.opts.toast('joined', name)
      }
      this.lastSeen.set(actor, t)
    }
    for (const [actor, name] of this.known) {
      if (now.has(actor) || this.pendingLeave.has(actor) || quietRoom) continue
      const id = this.setTimer(() => {
        this.pendingLeave.delete(actor)
        this.known.delete(actor)
        this.opts.toast('left', name)
      }, this.grace)
      this.pendingLeave.set(actor, id)
    }
    const next = new Map(now)
    for (const [actor] of this.pendingLeave) if (!next.has(actor)) next.set(actor, this.known.get(actor) ?? '')
    this.known = next
  }

  dispose(): void {
    for (const id of this.pendingLeave.values()) this.clearTimer(id)
    this.pendingLeave.clear()
  }
}
