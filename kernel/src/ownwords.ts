// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// WHAT A PERSON WROTE, LOOKED AFTER BY THEIR OWN COPY. No DOM.
//
// Six files:
//   ownwords.ts    this one: the rules; one place (a title, a property) and lists by id (remarks); what the session calls; the note in the file
//   gridwords.ts   a table: what its rows and columns are called, and the same rules cell by cell
//   ownletters.ts  the letters of a line, which merge by themselves until the line is deleted and put back
//   wordsin.ts     is one text a part of another? Used by all three
//   unseen.ts      which of my words somebody may not have seen; gonewords.ts: a place that was deleted with such words in it
// The session (sync/session.ts `putBack`) asks after each arrival: `look()` for values, `after()` for lines. What is to go in again
// goes in as an edit of this copy; what is to be told goes to the app (spaces/src/clashui.ts). What an app has to say about its
// document is `WordsHost` (spaces/src/ownplaces.ts).
//
// In this file, from the top: `Clash` and `Watch`, what every kind of value gives; `Mine`, the mark of one place, with `judge`, which
// is the rules; `NamedWatch`, places with names; `single`, `byKey`, `words`, `byId`, how a value is cut into places; `knewOf`, had
// they seen it; `thisBrowser`, where a note was made; `OwnWords`, all values of a document.
//
// A table, a list of remarks, a title: each travels as one value, and of two written apart one stands. The other
// writer's words were in the one that does not, though the one who wrote the first never meant to take them out. So each
// copy marks what its own person wrote, place by place (a cell, a remark, a title), and looks when a value arrives:
//   R1  it puts back only what its own person wrote;
//   R2  only into the newest value it holds, taking over all the rest of it;
//   R3  only against a write whose writer had not seen it. One who had, has the last word;
//   R4  never where another person wrote something else: theirs stands, and this person is told (`Clash`).
// Whether a writer had seen a value: a write says which value of somebody else's it stands on (sync/crdt.ts SetOp.pr), and
// that one again. The chain back from what stands either meets my stamp or goes past it (`knewOf`). A write that does not say (a
// copy on an older version, a node that came back otherwise than it went) may have; then mine is put back where the place reads as it did
// before I wrote, and once only; the next time I am told. (Where only a link of the chain is still on its way: a few times.)
//
// Two copies that both put back at once: one of their values stands, it has all that was there and one person's words
// more, and the other does it again on top. So with n people it is over after n rounds at most. (scripts/test-ownwords.ts)
//
// A mark holds stamps, and hashes of what stands there and stood there before: no words, but whoever has the file can try a
// short one ("yes", a number) against its hash. So it is for the person's own file only. It works wherever that file is opened;
// but whoever opens it in another browser may be somebody else, so a mark from there says so (`other`), and the app then tells
// what the copy had, not what "you" wrote.
import type { GoneHost, Said } from './gonewords.ts'
import { holds } from './wordsin.ts'
import { lsGet, lsSet } from './storage.ts'
import { contentHash, type Op, type Reg } from './sync/crdt.ts'

/** `own`: it is a mark of this person's own, whatever name it was made under (a file does not keep all of them). */
export type Asks = (r: Reg, own?: true) => Knew
/** Had they seen it? undefined: they do not say. null: what they stand on has not come here (yet). */
export type Knew = boolean | undefined | null
/** May I put mine back on a guess, after `n` of them? Against somebody who never says, once. Where only a link is missing, the
 *  next answer has it, as it stands on mine: a few times, for as many as may be on their way. */
export const mayGuess = (k: undefined | null, n = 0): boolean => n < (k === null ? 6 : 1)
/** What I wrote in one place and what stands there instead: null where nothing does. `part`: the place, by a name that stays with it. */
export interface Clash { part: string; mine: string; theirs: string | null; /** a row or a column that is gone, cell by cell */ line?: Array<[name: string, says: string]>; /** written in another browser: whoever sits here may be somebody else */ other?: true }
/** A place as it is now: what stands there (null: nothing; undefined: it is gone), and whether this person wrote it since. */
export interface PlaceNow { says: string | null | undefined; own: boolean }
/** One value under watch. `now` is what this copy has. */
export interface Watch {
  /** This person wrote it: the value as it is now, under that stamp. `undo`: by an undo or a redo */
  local(value: unknown, r: Reg, names?: string[], undo?: boolean): void
  /** A value has come, under `r`. `value`: the one to have instead, with what is mine in it. */
  meet(value: unknown, r: Reg, knew: Asks, names?: string[]): { value?: unknown; clash: Clash[] }
  /** the words of this person's in it whose replacing nobody had seen */
  mine(knew: Asks): Mine[]
  /** …and that place now */
  place(part: string): PlaceNow
  /** The value as it is now with what I had written in those places: an edit of mine like any other. */
  mend(lost: readonly Clash[]): unknown
  /** nothing of this person's is in it */
  readonly idle: boolean
  /** what the parts of this value are called, if it is the one this copy has now */
  names?(value: unknown): string[] | undefined
  /** `slips`: also what was taken back. `most`: so many characters; the words first, then what was taken out, the newest of each */
  save(slips?: boolean, most?: number): unknown
  /** marks that `save` gave for this same value. `other`: in another browser */
  load(value: unknown, saved: unknown, other?: boolean): boolean
}

const J = JSON.stringify
/** What to tell of a mark that gives way. */
export const told = (part: string, m: Mine, theirs: string | null, mine = m.v!): Clash => ({ part, mine, theirs, ...(m.other && { other: true }) })
/** Of a value: enough to know it again. */
export const mark = (v: string | null): string => (v === null ? '-' : `${v.length.toString(36)}${contentHash(v)}`)
const same = (a: Reg, b: Reg): boolean => a[0] === b[0] && a[1] === b[1]
const less = (a: Reg, b: Reg): boolean => a[0] < b[0] || (a[0] === b[0] && a[1] < b[1])
const MOST_WAS = 40

/** Somebody who had seen mine wrote on in it (`now`), and now somebody puts `theirs` there who had not seen that: mine went with it. */
export const wentAlong = (lent: Mine | undefined, now: string | null, theirs: string | null, knew: Knew): boolean => !!lent?.v && !knew && holds(bare(lent.v), bare(now)) && !holds(bare(lent.v), bare(theirs))
/** a text that is kept as JSON (`byKey`), without its quotes */
const bare = (v: string | null): string => (v && v.length > 1 && v[0] === '"' && v.endsWith('"') ? v.slice(1, -1) : v ?? '')

/** One place: what I wrote there, the stamps it went out under, and what stood there before. */
export class Mine {
  /** only how it looks was changed (Parts.says); not in the file, so that after opening it again it is told of */
  look = false
  v: string | null
  /** the stamp it went out under: every later one of mine has it as well */
  r: Reg
  was: Set<string>
  /** what stood there before the first of my writes: back at that, nothing of mine is there */
  from: string
  /** how often it was put back although nobody could say whether they had seen it */
  tried = 0
  /** it comes from a note another browser made: the same person at another computer, or somebody the file was sent to. Until they write here */
  other = false
  /** I wrote here and took it back: it says what it said before I did. The stamp of what I took back. Whoever had that and writes
   *  something else in the same value brings it here again; then the place goes back once more. It is nobody's loss otherwise. */
  slip?: Reg
  /** the first stamp I wrote here under */
  private first: Reg
  constructor(v: string | null, before: string, r: Reg, was: Iterable<string> = []) { this.v = v; this.from = before; this.r = r; this.first = r; this.was = new Set(was); this.was.add(before) }
  /** Words of this person's, and not only a place as it was before them. */
  get words(): string | null { return this.slip ? null : this.v }
  /** …and what would be gone if this went. Also what I took back, if they had seen the slip and took what it covered for gone. */
  risk(knew: Asks): string | null { return !this.slip || knew(this.slip, true) === true ? this.v : null }
  /** I wrote here, or wrote again. `past`: what stood here before; `typed`: what this person typed in this window, by place;
   *  `over`: since when `before` stood here. */
  static next(old: Mine | undefined, before: string | null, v: string | null, r: Reg, past: Iterable<string> = [], typed = new Set<string>(), at = '', undo = false, over?: Reg): Mine {
    const m = new Mine(v, old ? old.from : mark(before), r, [...(old?.was ?? []), ...past])
    m.was.add(mark(before))
    // it stood here once and is back, by undo: whoever wrote it, it was perhaps not the one who took it back
    const key = `${at} ${mark(v)}`
    if ((undo || m.was.has(mark(v))) && !typed.has(key)) m.other = true
    else { typed.add(key); if (typed.size > 2000) typed.delete(typed.values().next().value!) }
    m.fresh = !!v && !m.was.has(mark(v))
    m.over = old && over && same(over, old.r) ? old.over : over // (what I wrote over my own: what that was written over)
    if (old) m.first = old.first
    if (old && mark(v) === old.from) m.slip = m.first
    m.was.delete(mark(v))
    for (const w of m.was) { if (m.was.size <= MOST_WAS) break; if (w !== m.from) m.was.delete(w) }
    return m
  }
  /** Something else stands there now. */
  judge(theirs: string | null, knew: Asks): 'mine' | 'theirs' | 'clash' {
    const k = this.seen(knew)
    if (k) return 'theirs'
    // (what I took back they had not seen at all: then they wrote the same by themselves, and mean it)
    if (!this.was.has(mark(theirs)) || (this.slip && knew(this.slip, true) === false)) return this.risk(knew) ? 'clash' : 'theirs'
    if (k === undefined || k === null) { if (!mayGuess(k, this.tried)) return this.risk(knew) ? 'clash' : 'theirs'; this.tried++ }
    return 'mine'
  }
  /** Somebody wrote the same at the same time, and theirs stands: whoever has seen that has seen mine, too. Where it stood there
   *  before, or I took something out, they may have it so from then: only if they had seen what somebody else had there, that I wrote over. */
  alike(r: Reg, knew: Asks): void { if (this.seen(knew) === false && (this.fresh || !this.over?.[0] || this.over[1] === r[1] || knew(this.over))) this.also = r }
  /** since when somebody else's stood here that I wrote over (0: from the start; and whoever wrote it had seen it) */
  private over?: Reg
  /** what I wrote had not stood here before */
  private fresh = false
  private also?: Reg
  seen(knew: Asks): Knew {
    const k = knew(this.r, true), a = k || !this.also ? undefined : knew(this.also)
    // (after the file was opened again the way back to mine may not be known any more, and the one to theirs is)
    return a || k === false && this.also ? a : k
  }
  save(): unknown[] {
    const over = !this.fresh && this.over?.[0] ? [this.over[0], this.over[1]] : 0, first = same(this.first, this.r) ? 0 : [this.first[0], this.first[1]]
    const more = [this.tried, this.other ? 1 : 0, this.slip ? 1 : 0, first, this.also ?? 0, over]
    while (more.length && !more[more.length - 1]) more.pop()
    return [mark(this.v), this.from, [...this.was].filter((w) => w !== this.from), [this.r[0], this.r[1]], ...more]
  }
  static load(v: string | null, s: unknown, other = false): Mine | null {
    if (!Array.isArray(s) || s[0] !== mark(v) || typeof s[1] !== 'string') return null
    const r = stamp(s[3])
    if (!r || !Array.isArray(s[2]) || s[2].length > MOST_WAS || !s[2].every((w) => typeof w === 'string')) return null
    const m = new Mine(v, s[1], r, s[2] as string[])
    m.tried = Math.max(0, Number(s[4]) || 0); m.other = other || !!s[5]; m.over = stamp(s[9]) ?? undefined
    const first = stamp(s[7]) ?? r, also = stamp(s[8]), on = also && stamp((s[8] as unknown[])[2])
    if (also) m.also = on ? [also[0], also[1], [on[0], on[1]]] : also
    m.first = first; if (s[6]) m.slip = first
    return m
  }
}
/** Of these, saved, as many as fit into `most` characters: the words first, then what was taken out, the newest of each. In their order. */
export function fitting<T>(l: readonly T[], most: number, of: (x: T) => Mine, save: (x: T) => unknown): unknown[] {
  if (most === Infinity) return l.map(save)
  const out = new Map<T, unknown>()
  let size = 2
  for (const x of [...l].sort((a, b) => Number(!of(a).v) - Number(!of(b).v) || of(b).r[0] - of(a).r[0])) { const one = save(x); size += J(one).length + 1; if (size > most) break; out.set(x, one) }
  return l.flatMap((x) => (out.has(x) ? [out.get(x)] : []))
}
export const stamp = (v: unknown): Reg | null => (Array.isArray(v) && Number.isSafeInteger(v[0]) && v[0] >= 0 && typeof v[1] === 'string' ? [v[0], v[1]] : null)

/** How a value is made of places, each with a name that stays with it. */
export interface Parts {
  read(value: unknown): Map<string, string>
  /** what of it is words: a value changed otherwise is not told of when its place is deleted (none: all of it) */
  says?(v: string | null): string
  /** `value` with these places as given (null: not there). What has no place in it any more is named in `left`. */
  write(value: unknown, puts: Map<string, string | null>, mine: unknown): { value: unknown; left: string[] }
}

/** A value whose places have names: remarks by their ids, notes by their keys, or one place only. */
export class NamedWatch implements Watch {
  private marks = new Map<string, Mine>()
  /** marks of what stood in each place before, whoever wrote it, if whoever replaced it had seen it: that it is over is settled */
  private past = new Map<string, Set<string>>()
  /** since when what stands in a place stands there */
  private since = new Map<string, Reg>()
  private first: Reg
  /** what somebody replaced who had seen it: mine again when it is back (they took theirs back) */
  private lent = new Map<string, Mine>()
  private readonly typed = new Set<string>()
  private now: unknown
  private readonly parts: Parts
  constructor(parts: Parts, value: unknown, r: Reg) { this.parts = parts; this.now = value; this.first = r }
  get idle(): boolean { return !this.marks.size }

  local(value: unknown, r: Reg, _?: string[], undo = false): void {
    const a = this.parts.read(this.now), b = this.parts.read(value)
    this.now = value
    for (const k of new Set([...a.keys(), ...b.keys()])) {
      const was = a.get(k) ?? null, v = b.get(k) ?? null
      if (was === v) continue
      const had = this.marks.get(k), m = Mine.next(had, was, v, r, this.past.get(k), this.typed, k, undo, this.since.get(k) ?? this.first), { says } = this.parts
      m.look = !!says && (!had || had.look) && says(was) === says(v)
      this.marks.set(k, m)
      this.passed(k, was); this.since.set(k, r); this.lent.delete(k)
    }
  }

  /** What stands here now, and what stood here until now. */
  private look(value: unknown, r: Reg, knew: Asks): void {
    const a = this.parts.read(this.now), b = this.parts.read(value)
    for (const k of new Set([...a.keys(), ...b.keys()])) {
      const v = a.get(k) ?? null
      if ((b.get(k) ?? null) === v) continue
      if (knew(this.since.get(k) ?? this.first)) this.passed(k, v)
      this.since.set(k, r)
      if (this.since.size > 300) this.since.delete(this.since.keys().next().value!)
    }
    this.now = value
  }
  private passed(k: string, v: string | null): void {
    const p = this.past.get(k) ?? new Set<string>()
    this.past.delete(k); this.past.set(k, p)
    p.delete(mark(v)); p.add(mark(v))
    if (p.size > 24) p.delete(p.values().next().value!)
    if (this.past.size > 300) this.past.delete(this.past.keys().next().value!)
  }

  meet(value: unknown, r: Reg, knew: Asks): { value?: unknown; clash: Clash[] } {
    const theirs = this.parts.read(value), puts = new Map<string, string | null>(), clash: Clash[] = []
    for (const [k, m] of this.lent) if ((theirs.get(k) ?? null) === m.v) { this.lent.delete(k); if (!this.marks.has(k)) this.marks.set(k, m) }
    const here = this.parts.read(this.now)
    for (const [k, m] of this.lent) if (!this.marks.has(k) && wentAlong(m, here.get(k) ?? null, theirs.get(k) ?? null, knew(this.since.get(k) ?? this.first))) { this.lent.delete(k); clash.push(told(k, m, theirs.get(k) ?? null)) }
    for (const [k, m] of this.marks) {
      const t = theirs.get(k) ?? null
      if (t === m.v) { m.alike(r, knew); continue }
      const j = m.judge(t, knew)
      if (j === 'mine') { puts.set(k, m.v); continue }
      this.marks.delete(k)
      if (j === 'theirs' && m.words) this.lent.set(k, m)
      if (j === 'clash') clash.push(told(k, m, t))
    }
    if (!puts.size) { this.look(value, r, knew); return { clash } }
    const out = this.parts.write(value, puts, this.now)
    for (const k of out.left) {
      const m = this.marks.get(k)
      if (m?.risk(knew)) clash.push(told(k, m, null))
      this.marks.delete(k); puts.delete(k)
    }
    this.look(puts.size ? out.value : value, r, knew)
    return puts.size ? { value: out.value, clash } : { clash }
  }

  mine(knew: Asks): Mine[] { return [...this.marks.values()].filter((m) => m.risk(knew) && !m.seen(knew)) }
  place(part: string): PlaceNow { return { says: this.parts.read(this.now).get(part) ?? null, own: this.marks.has(part) && !this.marks.get(part)!.slip } }
  mend(lost: readonly Clash[]): unknown {
    const puts = new Map(lost.map((c) => [c.part, c.mine])), out = this.parts.write(this.now, puts, this.now)
    // what belonged to one that is gone stands for itself: a reply is a remark
    return out.left.length ? this.parts.write(out.value, new Map(out.left.map((k) => [k.slice(k.indexOf('/') + 1), puts.get(k)!])), this.now).value : out.value
  }


  save(slips = true, most = Infinity): unknown { return fitting([...this.marks].filter(([, m]) => slips || !m.slip), most, ([, m]) => m, ([k, m]) => [k, ...m.save()]) }
  load(value: unknown, saved: unknown, other = false): boolean {
    this.now = value
    const at = this.parts.read(value)
    for (const s of Array.isArray(saved) ? saved : []) {
      if (!Array.isArray(s) || typeof s[0] !== 'string') continue
      const m = Mine.load(at.get(s[0]) ?? null, s.slice(1), other)
      if (m) { this.marks.set(s[0], m); if (!m.other) this.typed.add(`${s[0]} ${mark(m.v)}`) }
    }
    return !this.idle
  }
}

/** One place. An empty text and none are the same. */
export const single: Parts = {
  read: (v) => new Map(v === undefined || v === null || v === '' ? [] : [['', typeof v === 'string' ? v : `\0${J(v)}`]]),
  write: (_, puts) => { const v = puts.get('') ?? null; return { value: v === null ? undefined : v.startsWith('\0') ? JSON.parse(v.slice(1)) : v, left: [] } },
}
/** A map of texts by key. */
export const byKey: Parts = {
  read: (v: Record<string, unknown> | undefined) => new Map(Object.entries(v ?? {}).map(([k, x]) => [k, J(x)])),
  write: (v: Record<string, unknown> | undefined, puts) => {
    const out = { ...v }
    for (const [k, x] of puts) if (x === null) delete out[k]; else out[k] = JSON.parse(x)
    return { value: out, left: [] }
  },
}
/** Words in a list, each once: other names of a page. */
export const words: Parts = {
  read: (v) => new Map((Array.isArray(v) ? v : []).filter((x) => typeof x === 'string').map((x) => [x, x])),
  write: (v: string[] | undefined, puts) => {
    const out = (v ?? []).filter((x) => puts.get(x) !== null)
    for (const [, x] of puts) if (x !== null && !out.includes(x)) out.push(x)
    return { value: out.length ? out : undefined, left: [] }
  },
}
type Item = { id: string } & Record<string, unknown>
const items = (v: unknown): Item[] => (Array.isArray(v) ? v.filter((x): x is Item => !!x && typeof x === 'object' && typeof x.id === 'string') : [])
/** Put `it` into `list` behind the nearest of those that stand before it in `mine`. */
function placeIn(list: Item[], it: Item, mine: Item[]): void {
  const at = mine.findIndex((x) => x.id === it.id)
  for (let i = at - 1; i >= 0; i--) { const n = list.findIndex((x) => x.id === mine[i].id); if (n >= 0) { list.splice(n + 1, 0, it); return } }
  if (at === 0 && mine.length > 1) list.unshift(it); else list.push(it)
}
/**
 * A list of things with ids; `inner` names a list of such things in each (the replies to a remark), whose items are places
 * of their own; `flags` are what somebody sets on one without writing in it (a tick), a place of their own as well: `<id>!`. One I deleted goes again only if nobody has put anything into it that I did not know.
 */
export const byId = (inner?: string, flags: readonly string[] = []): Parts => ({
  read(v) {
    const out = new Map<string, string>()
    for (const it of items(v)) {
      const { [inner ?? '']: kids, ...head } = it, set = flags.filter((f) => f in head).map((f) => [f, head[f]] as const)
      for (const f of flags) delete head[f]
      out.set(it.id, J(inner ? head : it))
      if (set.length) out.set(`${it.id}!`, J(Object.fromEntries(set)))
      if (inner) for (const r of items(kids)) out.set(`${it.id}/${r.id}`, J(r))
    }
    return out
  },
  write(v, puts, mine) {
    let list = items(v).map((x) => ({ ...x })), left: string[] = []
    const own = items(mine)
    for (const [k, x] of puts) {
      if (k.includes('/') || k.endsWith('!')) continue
      const at = list.findIndex((y) => y.id === k)
      if (x === null) { if (!inner || items(list[at]?.[inner]).every((r) => puts.get(`${k}/${r.id}`) === null)) list = list.filter((y) => y.id !== k); else left.push(k); continue }
      const it = JSON.parse(x) as Item
      if (at < 0) placeIn(list, it, own); else list[at] = { ...it, ...Object.fromEntries(flags.filter((f) => f in list[at]).map((f) => [f, list[at][f]])), ...(inner && list[at][inner] ? { [inner]: list[at][inner] } : {}) }
    }
    for (const [k, x] of puts) if (k.endsWith('!')) { // (on one that is gone there is nothing to set)
      const it = list.find((y) => `${y.id}!` === k)
      if (it) { for (const f of flags) delete it[f]; Object.assign(it, x === null ? {} : JSON.parse(x)) }
    }
    for (const [k, x] of puts) {
      const cut = k.indexOf('/')
      if (cut < 0 || !inner) continue
      const id = k.slice(0, cut), it = list.find((y) => y.id === id), rid = k.slice(cut + 1)
      if (!it) { if (x !== null) left.push(k); continue }
      const kids = items(it[inner]).filter((r) => r.id !== rid)
      if (x !== null) placeIn(kids, JSON.parse(x) as Item, items(own.find((y) => y.id === id)?.[inner]))
      if (kids.length) it[inner] = kids; else delete it[inner]
    }
    return { value: list.length ? list : undefined, left }
  },
})

/** What the app says about its document (sync/session.ts SyncHost.words). */
export interface WordsHost {
  /** the names of the values it may want to watch */
  readonly keys: ReadonlySet<string>
  /** what somebody writes in a node of a node, besides its text: a change of one of these is words (`wroteSince`) */
  readonly said: ReadonlySet<string>
  /** a place that goes with words in it is told of by the session (gonewords.ts); spaces has its own way (spaces/src/lostwords.ts) */
  readonly gone?: GoneHost
  /** A value somebody writes words in: how to watch it. `item`: the document, or the node that has it. */
  watch(k: string, item: Record<string, unknown>, node: string): ((value: unknown, r: Reg, names?: string[]) => Watch) | undefined
  /** What the parts of a value are called that has no names in it, from what they were called before (gridwords.ts). */
  name?(k: string, item: Record<string, unknown>, before: unknown, had: string[] | undefined, after: unknown, gone: Gone[]): string[] | undefined
  /** The change from `before` to `after`, two texts, made in `mine`. */
  rebase(before: string, after: string, mine: string): string
  /** Write a value where words were put back, with all that follows from it. */
  put(k: string, item: Record<string, unknown>, value: unknown): void
}
/** A part taken out here, and what it was called: put in again, it is the same one. */
export interface Gone { name: string; is: string }
/** One value whose words were replaced by words of somebody else's. */
export interface LostWords extends Clash { node: string; k: string }

interface Kept { node: string; k: string; watch: Watch; last: Reg; links: Map<string, Reg | null>; at: number }
const NAME = (r: Reg): string => `${r[0]} ${r[1]}`
const MOST_LINKS = 2000, MOST_KEPT = 4000, SAVE_SIZE = 256_000, KEEP_MS = 365 * 86_400_000

/** Had the writer of what stands under `from` seen this one, of mine, or (where its writer is not among `me`) of somebody else's? */
export function knewOf(from: Reg, mine: Reg, link: (r: Reg) => Reg | null | undefined, me: readonly string[] = [], mark?: true): Knew {
  let r: Reg | null | undefined = from
  const own = mark || !me.length || me.includes(mine[1]), on = own ? undefined : mine[2] ?? link(mine)
  for (let n = 0; r && n < MOST_LINKS; r = link(r), n++) {
    if (less(r, mine)) return false
    if (!own) { // what somebody else wrote later has it only if they went on from there, and had nothing of anybody else's in between
      const to = r[1] === mine[1] && link(r)
      if (same(r, mine) || (to && on && same(to, on))) return true
      continue
    }
    // it, or a later one of mine: what is in a mark is in all I wrote since, in this window and in those the file had before it
    const at = me.indexOf(r[1]) // (a name that is not kept any more is older than those that are)
    if (r[1] === mine[1] || (at >= 0 && me.indexOf(mine[1]) < at)) return true
  }
  return r === undefined ? null : undefined
}

/** In which browser a note was made: a number drawn for this one document and kept in this browser. It says nothing about anybody,
 *  and two files of one person have nothing in common by it. undefined: this browser has none, or keeps nothing. */
export function thisBrowser(docId: string, draw = false): string | undefined {
  const key = `bento-wrote-${docId}`, n = lsGet(key) ?? ''
  if (n || !draw) return n || undefined
  const drawn = [...crypto.getRandomValues(new Uint8Array(12))].map((b) => b.toString(16).padStart(2, '0')).join('')
  return lsSet(key, drawn) ? drawn : undefined
}

/** The document this looks at, as the session has it. */
export interface WordsView {
  /** the document or a node by its key; undefined: it is not there */
  item(node: string): Record<string, unknown> | undefined
  /** the stamp of the value a node has under `k` */
  held(node: string, k: string): Reg
  /** the names this person wrote under, in the windows this file had, the present one last */
  names?(): readonly string[]
  /** …with all that its writer said about it */
  said(node: string, k: string): Reg | undefined
}

export class OwnWords {
  private kept = new Map<string, Kept>()
  private readonly host: WordsHost
  private readonly view: WordsView
  constructor(host: WordsHost, view: WordsView) { this.host = host; this.view = view }

  private gone = new Map<string, Gone[]>()
  /** …and what they were called before, for the edit that is being made */
  private names = new Map<string, string[] | undefined>()
  /** the value a node had when I deleted it, and what its parts were called */
  private last = new Map<string, { value: unknown; had: string[] | undefined; on: Reg | undefined }>()
  /** What the parts of a value I am just writing are called. `back`: it comes with a node I put back; if I do not know, nor do I say. */
  nameParts(node: string, k: string, before: unknown, after: unknown, back = false): string[] | undefined {
    const item = this.host.name && this.host.keys.has(k) ? this.view.item(node) : undefined
    if (!item) return undefined
    const key = `${node} ${k}`, own = this.kept.get(key)?.watch.names?.(after)
    if (own) return own
    const last = back ? this.last.get(key) : undefined
    if (back && !last) return undefined
    const had = last ? last.had : this.view.said(node, k)?.[3]
    if (last) before = last.value
    this.names.set(key, had)
    let gone = this.gone.get(key)
    if (!gone) { if (this.gone.size > 200) this.gone.clear(); this.gone.set(key, gone = []) }
    return this.host.name!(k, item, before, had, after, gone)
  }

  /** I put a node back: which of its values say once more what they are, and what they stand on. It is what I had there when I deleted it, if it
   *  says the same now; the others are to know whether I had seen what they had written. */
  putBack(node: string, item: Record<string, unknown>): Array<{ k: string; on?: Reg; nm?: string[] }> {
    const out: Array<{ k: string; on?: Reg; nm?: string[] }> = []
    for (const k of this.host.keys) {
      const last = this.last.get(`${node} ${k}`), nm = k in item ? this.nameParts(node, k, item[k], item[k], true) : undefined
      const on = last?.on && J(last.value) === J(item[k]) ? last.on : undefined
      if (on || nm) out.push({ k, on, nm })
    }
    return out
  }

  private static nodeOf(o: { el?: string; sl?: string }, doc: string): string { return o.el ?? o.sl ?? doc }

  /** These edits have just been made here, from a document in which `was` finds a node. */
  wrote(ops: readonly Op[], doc: string, was: (node: string) => Record<string, unknown> | undefined, undo = false, now = Date.now()): void {
    for (const o of ops) {
      if (o.op === 'ins') { this.madeAnew(o.id, [o.l, o.a], undo); continue }
      if (o.op === 'del') for (const id of [o.id, ...(o.cas ?? [])]) {
        const old = was(id)
        for (const k of old ? this.host.keys : []) if ((k in old! || this.kept.has(`${id} ${k}`)) && this.host.watch(k, old!, id)) {
          if (this.last.size > 400) this.last.delete(this.last.keys().next().value!)
          const held = this.view.held(id, k), said = this.view.said(id, k)
          this.last.set(`${id} ${k}`, { value: copy(old![k]), had: said?.[3], on: held[0] ? this.view.names?.().at(-1) === held[1] && said?.[2] ? said[2] : held : undefined })
        }
      }
      if (o.op !== 'set' || !this.host.keys.has(o.k)) continue
      const node = OwnWords.nodeOf(o, doc), key = `${node} ${o.k}`, item = this.view.item(node), r: Reg = [o.l, o.a]
      const make = item && this.host.watch(o.k, item, node)
      if (!item || !make) { this.kept.delete(key); continue } // (a table that is a line of text now)
      let w = this.kept.get(key)
      if (!w) {
        const had = this.names.get(key), old = was(node), last = this.last.get(key)
        if (!(old || last)) continue
        w = { node, k: o.k, watch: make(copy(old ? old[o.k] : last!.value), o.pr ?? [0, ''], had), last: r, links: new Map(), at: now }
      }
      w.watch.local(copy(item[o.k]), r, o.nm, undo)
      this.link(w, r, o.pr)
      w.last = r; w.at = now
      this.kept.delete(key) // to the end: the newest are kept longest
      this.kept.set(key, w)
    }
    this.names.clear()
    this.few()
  }
  private few(): void {
    if (this.kept.size <= MOST_KEPT) return
    for (const idle of [true, false]) for (const [k, w] of this.kept) { if (this.kept.size <= MOST_KEPT * 0.9) return; if (w.watch.idle === idle) this.kept.delete(k) }
  }
  /** I put a node back: what it has now is what I say, words of mine or not. */
  private madeAnew(id: string, r: Reg, undo: boolean): void {
    for (const w of this.kept.values()) if (w.node === id || w.node.startsWith(`${id}\u001f`)) {
      const item = this.view.item(w.node)
      if (item && this.host.watch(w.k, item, w.node)) { w.watch.local(copy(item[w.k]), r, undefined, undo); w.last = r }
    }
  }
  private link(w: Kept, r: Reg, pr: Reg | undefined): void {
    if (w.links.size > MOST_LINKS) w.links.delete(w.links.keys().next().value!)
    if (pr || !w.links.has(NAME(r))) w.links.set(NAME(r), pr ? [pr[0], pr[1]] : null)
  }
  /** Edits have come and are about to be taken in, whatever becomes of them: what each says it stands on. A value nobody has
   *  written here yet is watched from now on, for what stood there before anybody did. */
  hear(ops: readonly Op[], doc: string, now = Date.now()): void {
    for (const o of ops) {
      if (o.op !== 'set' || !this.host.keys.has(o.k)) continue
      const node = OwnWords.nodeOf(o, doc), key = `${node} ${o.k}`
      let w = this.kept.get(key)
      if (!w) {
        const item = this.view.item(node), make = item && this.host.watch(o.k, item, node)
        if (!make) continue
        w = { node, k: o.k, watch: make(copy(item[o.k]), this.view.held(node, o.k), this.view.said(node, o.k)?.[3]), last: this.view.held(node, o.k), links: new Map(), at: now }
        this.kept.set(key, w)
      }
      this.link(w, [o.l, o.a], o.pr)
    }
    this.few()
  }

  /**
   * The document has taken in what came. What of mine it lacks, and what stands where I wrote: `put` writes the first into
   * the document (and must be sent), `lost` is for its person to be told.
   */
  look(): { put: Array<() => void>; lost: LostWords[] } {
    const put: Array<() => void> = [], lost: LostWords[] = []
    for (const w of this.kept.values()) {
      const r = this.view.held(w.node, w.k), item = same(r, w.last) ? undefined : this.view.item(w.node)
      if (!item) continue // as it was; or deleted: it may come back
      const said = this.view.said(w.node, w.k)
      if (said) this.link(w, r, said[2])
      w.last = r
      // (many places ask the same: one answer for each stamp)
      const asked = new Map<string, Knew>(), knew: Asks = (mine, own) => {
        const id = NAME(mine) + (own ? '!' : '')
        if (!asked.has(id)) asked.set(id, knewOf(r, mine, (x) => w.links.get(NAME(x)), this.view.names?.(), own))
        return asked.get(id)
      }
      // one value that cannot be read must not keep the others from being looked after
      try {
        if (!this.host.watch(w.k, item, w.node)) { // a table that somebody made a line of text
          const mine = w.watch.mine(knew)
          this.kept.delete(`${w.node} ${w.k}`)
          if (mine.length) lost.push({ ...told('', mine.find((m) => m.other) ?? mine[0], null, mine.map((m) => m.v).join(' · ')), node: w.node, k: w.k })
          continue
        }
        const out = w.watch.meet(copy(item[w.k]), said?.[2] ? [r[0], r[1], said[2]] : r, knew, said?.[3])
        for (const c of out.clash) lost.push({ ...c, node: w.node, k: w.k })
        if ('value' in out) put.push(() => this.host.put(w.k, item, copy(out.value)))
      } catch (err) { this.kept.delete(`${w.node} ${w.k}`); console.error('[bento-sync] looking after words failed', err) }
    }
    return { put, lost }
  }

  /** What this person wrote in values, by node, where `may` says that somebody may not have seen it. */
  since(may: (r: Reg) => boolean): Map<string, Said[]> {
    const out = new Map<string, Said[]>()
    for (const w of this.kept.values()) {
      const l = w.watch.mine(() => undefined).filter((m) => m.words && !m.look && may(m.r)).map((m) => ({ k: w.k, v: m.words! }))
      if (l.length) out.set(w.node, [...(out.get(w.node) ?? []), ...l])
    }
    return out
  }

  /** Where words of mine were replaced: what is there now? undefined: that value is gone, or not looked after any more. */
  place(l: LostWords): PlaceNow | undefined { return this.view.item(l.node) ? this.kept.get(`${l.node} ${l.k}`)?.watch.place(l.part) : undefined }
  /** What I had written goes in again there. Those that found their place. */
  mend(lost: readonly LostWords[]): LostWords[] {
    const by = new Map<string, LostWords[]>()
    for (const l of lost) if (this.place(l)?.says !== undefined || l.line) by.set(`${l.node} ${l.k}`, [...(by.get(`${l.node} ${l.k}`) ?? []), l])
    return [...by].flatMap(([key, l]) => {
      const w = this.kept.get(key), item = w && this.view.item(w.node)
      if (!w || !item) return []
      this.host.put(w.k, item, copy(w.watch.mend(l)))
      return l
    })
  }

  /** For the file, what is known of the way back from what stands: what its writer says they stand on, which they say again as long
   *  as they go on (SetOp.pr), and the newest stamp of mine behind it. Whoever changes my word later stands on what they wrote. Without
   *  it, each of them would be taken for one who had not seen mine. */
  private back(w: Kept): [on: Reg, upto?: Reg] | undefined {
    const me = this.view.names?.() ?? [], on = w.links.get(NAME(w.last))
    if (!on || me.includes(w.last[1])) return undefined
    let r: Reg | null | undefined = on
    for (let n = 0; r && n < MOST_LINKS; r = w.links.get(NAME(r)), n++) if (me.includes(r[1])) return r === on ? [on] : [on, r]
    return [on]
  }
  /** For this person's own file: stamps and hashes, no words. The newest that fit. */
  save(now = Date.now()): unknown[] {
    const kept = [...this.kept.values()].reverse().filter((w) => !w.watch.idle && now - w.at <= KEEP_MS && this.view.item(w.node)), out = new Map<Kept, unknown[]>()
    let size = 0, back = 0
    // all the words first; what was taken back has what they leave of 32,000, and a little in any case, the newest first
    // (a value whose note is too large by itself has as much of it as there is room for, once the others have theirs)
    const note = (w: Kept, slips: boolean, most?: number): unknown[] => [w.node, w.k, w.at, [w.last[0], w.last[1]], w.watch.save(slips, most), ...(this.back(w) ?? [])], cut = new Set<Kept>()
    for (const slips of [false, true]) for (const w of slips ? [...kept.filter((x) => !out.has(x)), ...kept] : kept) {
      if (cut.has(w)) continue
      if (slips && !out.has(w)) {
        const head = J(note(w, false, 0)).length, one = note(w, false, SAVE_SIZE - size - head - 50), n = J(one).length
        cut.add(w)
        if (size + n <= SAVE_SIZE && n > head) { size += n; out.set(w, one) }
        continue
      }
      const one = note(w, slips), n = J(one).length, had = out.get(w), more = n - (had ? J(had).length : 0)
      if (size + more > SAVE_SIZE || (slips && (!more || (size + more > 32_000 && back + more > 4_000)))) continue
      if (slips) back += more
      size += more; out.set(w, one)
    }
    return [...out].sort(([a], [b]) => kept.indexOf(b) - kept.indexOf(a)).map(([, one]) => one)
  }
  /** What a file says, taken only as far as it fits the document beside it. `other`: another browser wrote it. */
  load(saved: unknown, other = false, now = Date.now()): void {
    if (!Array.isArray(saved) || J(saved).length > SAVE_SIZE * 2) return
    for (const s of saved) {
      if (!Array.isArray(s) || typeof s[0] !== 'string' || typeof s[1] !== 'string') continue
      const [node, k, at] = s as [string, string, unknown], last = stamp(s[3]), item = this.view.item(node)
      if (!last || !item || typeof at !== 'number' || !(now - at < KEEP_MS) || !same(last, this.view.held(node, k))) continue
      const make = this.host.watch(k, item, node), value = copy(item[k]), watch = make?.(value, last, this.view.said(node, k)?.[3])
      let fits = false
      try { fits = !!watch?.load(value, s[4], other) } catch { /* damaged: as if it said nothing */ }
      const on = stamp(s[5]), upto = stamp(s[6]), links = new Map<string, Reg | null>()
      if (on) links.set(NAME(last), on)
      if (on && upto) links.set(NAME(on), upto)
      if (watch && fits) this.kept.set(`${node} ${k}`, { node, k, watch, last, links, at: Math.min(at, now) })
    }
  }
}
const copy = <T>(v: T): T => (v === undefined ? v : JSON.parse(J(v)))
