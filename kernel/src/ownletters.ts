// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// MY LETTERS IN A LINE SOMEBODY DELETED AND PUT BACK, who had not seen them. No DOM. (The rules, and which file
// does what: ownwords.ts.)
//
// In this file, from the top: `Line`, a line with its letters; `lacksMine`, does it read as mine without what I typed last;
// `OwnLetters`, asked before an arrival (`before`) and after it (`after`: what goes in now, what in a moment, what is to be told).
//
// Letters of several people in one line merge, each by itself. But a line that comes back (a deletion taken back, a join, a
// cut) comes as it was on the copy that puts it back, and what others had typed in it meanwhile is not in it. Their own
// copies have it: so each looks, for its own person (the rules of ownwords.ts, and by the same reasons):
//   the line reads as mine does without what I typed last: they had not seen that, and changed nothing: it goes in again;
//   it reads otherwise and lacks letters of mine: it stands, and `lost` says so.
// Which letters are mine is in their names, so nothing is marked: kept are the names this person wrote under, and the ids of lines
// they put back themselves, whose letters have no names any more.

import { tokenize } from './sync/crdt.ts'
import { holds, inWord, matchTokens, wholeAt } from './wordsin.ts'

export interface Line { html: string; toks: ReadonlyArray<{ id: string; t: string; d?: 1 | undefined }>; born: { line: string; letters: string }; /** I put it back in an earlier window: which letters of it are mine is not known any more, so all may be */ whole?: boolean }
/** The document and its letters, as the session has them. */
export interface LettersView {
  /** the letters of a line, once somebody typed in it */
  toks(id: string): Line['toks'] | undefined
  /** `parked`: also of one the engine keeps while its page is deleted: nothing that is written there goes out */
  text(id: string, parked?: boolean): string | undefined
  /** when the line was put in, and since when its letters count: another, and those before are void */
  born(id: string): { line: string; letters: string }
  /** the change from `before` to `after` made in `mine` (the app's own undo needs the same) */
  rebase(before: string, after: string, mine: string): string
  put(id: string, html: string): void
}
const MOST = 300, NAMES = 60, KEEP_MS = 365 * 86_400_000

/**
 * Is `text` this line without what `me` typed from some moment on? It may still have letters that are deleted here: then whoever
 * put it back had not seen that, either. So it says nothing that is not known here, and lacks nothing but that.
 */
export function lacksMine(line: Line, me: (a: string) => boolean, text: string): boolean {
  const when = line.toks.map((k) => { const [c, a] = k.id.split('.'); return a !== undefined && me(a) && /^\d+$/.test(c) ? Number(c) : -1 })
  // the moments that leave as many letters as `text` has, or fewer by what is deleted here
  const by = new Map<number, number>()
  let left = 0, over = 0
  line.toks.forEach((k, i) => { if (k.d) over += k.t.length || 6; else { left += k.t.length; if (when[i] >= 0) by.set(when[i], (by.get(when[i]) ?? 0) + k.t.length) } })
  const clocks = [...by].sort((x, y) => y[0] - x[0]).flatMap(([c, n]) => { left -= n; return left <= text.length && text.length <= left + over ? [c] : [] })
  let tries = 3000 // (letters deleted here that are like their neighbours can be read in two ways)
  const reads = (since: number, i: number, at: number): boolean => {
    for (; i < line.toks.length; i++) {
      const k = line.toks[i], mine = when[i] >= since
      if (!k.d && mine) continue
      // (a deleted letter may have lost its text here (crdt.ts withoutDeleted). Of those only a space counts: a browser drops the
      // one at the end of a line when somebody types there)
      const t = k.t || (k.d ? /^(?: |&nbsp;)/.exec(text.slice(at, at + 6))?.[0] ?? '' : ''), there = !!t && text.startsWith(t, at)
      if (!k.d && !there) return false
      if (k.d && there && --tries > 0 && reads(since, i + 1, at + t.length)) return true
      if (there && !k.d) at += t.length
    }
    return at === text.length
  }
  return clocks.some((c) => tries > 0 && reads(c, 0, 0))
}

/** A line that stands without letters of mine: as it was with them, and which those are. */
export interface Missing { node: string; html: string; letters: Array<{ t: string; mine: boolean }> }

/** Which letter of the line each of `now` still is, by its name; '' for one it did not have. */
const kept = (l: Line, now: readonly string[]): string[] => named(l, matchTokens(now, l.toks.flatMap((k) => (k.d ? [] : [k.t]))))
function named(l: Line, at: Int32Array): string[] {
  const had = l.toks.filter((k) => !k.d)
  return [...at].map((to) => (to >= 0 ? had[to].id : ''))
}

/** …where the line is another's: a letter they have as well is not mine for that. Of a word it has to be the same word, written on
 *  or shortened: more than half of it is there. A sign or a space has to stand at a letter it stood at. */
function wordwise(l: Line, now: readonly string[]): string[] {
  const had = l.toks.flatMap((k) => (k.d ? [] : [k.t])), at = matchTokens(now, had), space = (t: string | undefined): boolean => t === undefined || /^(?:\s|&nbsp;)$/.test(t)
  const word = (l: readonly string[], i: number): [number, number] => { let a = i, z = i + 1; while (inWord(l[a - 1])) a--; while (inWord(l[z])) z++; return [a, z] }
  for (let i = 0, end; i < now.length; i = end) {
    end = i + 1
    if (!inWord(now[i])) continue
    end = word(now, i)[1]
    const from = new Map<number, number>() // the words its letters come from, and how many of each
    for (let k = i; k < end; k++) if (at[k] >= 0) { const [a] = word(had, at[k]); from.set(a, (from.get(a) ?? 0) + 1) }
    for (let k = i; k < end; k++) if (at[k] >= 0) { const [a, z] = word(had, at[k]); if (from.get(a)! * 2 <= z - a) at[k] = -1 }
  }
  const signs = now.flatMap((t, i) => {
    if (at[i] < 0 || inWord(t) || !/^(?:\s|&nbsp;|\p{P}|\p{S})$/u.test(t)) return []
    const before = i ? at[i - 1] >= 0 && at[i - 1] === at[i] - 1 : !at[i], after = i < now.length - 1 ? at[i + 1] === at[i] + 1 : at[i] === had.length - 1
    return (before && after) || (before && !space(now[i - 1])) || (after && !space(now[i + 1])) ? [] : [i]
  })
  for (const i of signs) at[i] = -1
  return named(l, at)
}

export class OwnLetters {
  /** the names this person wrote under, and when: this window's, and those of the windows the file had before */
  private readonly names = new Map<string, number>()
  /** …those among them that another browser's note named */
  private readonly others = new Set<string>()
  private readonly actor: string
  private readonly view: LettersView
  private held = new Map<string, Line>()
  /** lines that went, as they were */
  private gone = new Map<string, Line>()
  /** lines that lack letters of mine which are about to go in again (`later`), as they were */
  private owed = new Map<string, Line>()
  /** lines I deleted myself, as they were: put back, they have the text and no letters, and what of it is mine is known here */
  private own = new Map<string, Line>()
  constructor(view: LettersView, actor: string, saved: unknown, other = false, now = Date.now()) {
    this.view = view; this.actor = actor
    const { names, lines } = (saved && typeof saved === 'object' ? saved : {}) as { names?: unknown; lines?: unknown }
    if (Array.isArray(lines)) for (const id of lines.slice(-MOST)) { const html = typeof id === 'string' ? view.text(id, true) : undefined; if (html) this.own.set(id, { html, toks: [], born: { line: '', letters: '' }, whole: true }) }
    if (Array.isArray(names)) for (const x of names.slice(-NAMES)) if (Array.isArray(x) && typeof x[0] === 'string' && /^[\w-]{1,40}$/.test(x[0]) && typeof x[1] === 'number' && x[1] <= now && now - x[1] < KEEP_MS) { this.names.set(x[0], x[1]); if (other || x[2]) this.others.add(x[0]) }
    this.names.delete(actor)
  }
  /** May what this knows as this person's be somebody else's, from whom they have the file? */
  get other(): boolean { return this.others.size > 0 }
  waits(id: string): boolean { return this.owed.has(id) }
  /** What waits for its turn goes in now: the document is about to be saved. */
  hurry(): Array<() => void> { return [...this.turns.values()].splice(0) }
  private turns = new Map<string, () => boolean>()
  /** For the person's own file. `wrote`: they did, in this window. */
  save(wrote: boolean, now = Date.now()): { names?: Array<[string, number, 1?]>; lines?: string[] } {
    const names = [...[...this.names].filter(([, t]) => now - t < KEEP_MS).map(([a, t]): [string, number, 1?] => (this.others.has(a) ? [a, t, 1] : [a, t])), ...(wrote ? [[this.actor, now] as [string, number]] : [])].slice(-NAMES)
    const lines = [...this.own.keys()].filter((id) => { const html = this.view.text(id, true); return html !== undefined && this.has(this.line(id, html)) }).slice(-MOST)
    return { ...(names.length && { names }), ...(lines.length && { lines }) }
  }
  /** those names, the present one last */
  all(): string[] { return [...this.names.keys(), this.actor] }
  private mine = (a: string): boolean => a === this.actor || this.names.has(a)

  /** A line with its letters: those it had before I deleted it and put it back count as they did. */
  private line(id: string, html = this.view.text(id)): Line | undefined {
    if (html === undefined) return undefined
    const own = this.own.get(id), had = own?.toks.filter((k) => !k.d), toks = this.view.toks(id)
    const born = this.view.born(id), all = (t: string): Line['toks'][number] => ({ id: `0.${this.actor}.0`, t })
    if (own?.whole) return { html, born, whole: true, toks: toks ? toks.map((k) => (k.id[0] === 's' && !k.d ? all(k.t) : { ...k })) : [all(html)] }
    if (!toks) return own?.html === html ? { ...own, born } : undefined
    const seed = toks.filter((k) => k.id[0] === 's'), same = !!had && seed.length === had.length && seed.every((k, i) => k.t === had[i].t || (k.d && !k.t))
    let n = 0
    return { html, toks: toks.map((k) => (same && k.id[0] === 's' ? { ...k, id: had![n++].id } : { ...k })), born }
  }
  private has(l: Line | undefined): l is Line { return !!l?.toks.some((k) => !k.d && this.mine(k.id.split('.')[1])) }

  /** I delete this line. */
  going(id: string, html: string): void {
    const l = this.line(id, html)
    this.own.delete(id)
    if (this.has(l)) this.own.set(id, l)
    if (this.own.size > MOST) this.own.delete(this.own.keys().next().value!)
  }
  /** These lines may go, or come anew, in what is about to be taken in. */
  before(ids: Iterable<string>): void {
    this.held.clear()
    for (const id of ids) { const l = this.owed.get(id) ?? this.line(id); if (this.has(l)) this.held.set(id, l) }
  }
  /** The line is another one now that says `text`: what of that was mine before is mine still. */
  private carry(id: string, l: Line, text: string): void {
    this.own.delete(id)
    if (l.whole) { if (text === l.html) this.own.set(id, { html: text, toks: [], born: l.born, whole: true }); return }
    const now = tokenize(text), ids = wordwise(l, now)
    // letters typed since it came have their names: only of those it came with is it kept whose they were
    let at = 0
    const came = this.view.toks(id)?.flatMap((k) => { const name = k.d ? k.id : ids[at++]; return k.id[0] === 's' ? [{ id: name, t: k.t }] : [] })
    const next = { html: text, toks: came && at === now.length ? came : now.map((t, i) => ({ id: ids[i], t })), born: l.born }
    if (this.has(next)) this.own.set(id, next)
  }
  /** Do the letters of this line go on from this text? They may be another's, who put the line back in the same moment. */
  private grew(id: string, html: string): boolean {
    const seed = this.view.toks(id)?.filter((k) => k.id[0] === 's'), was = seed && tokenize(html)
    return !seed || !was || (seed.length === was.length && seed.every((k, i) => !k.t || k.t === was[i]))
  }
  /** …and now they have. `now`: to be put in again at once. `later`: typed in an earlier window; another that has this file open
   *  may do it, so in turn, if it is still so. `lost`: lines that stand without letters of mine. */
  after(): { now: Array<() => void>; later: Array<() => boolean>; lost: Missing[] } {
    const out = { now: [] as Array<() => void>, later: [] as Array<() => boolean>, lost: [] as Missing[] }
    for (const [id, l] of this.held) {
      const now = this.view.born(id)
      if (this.view.text(id) !== undefined && now.line === l.born.line && (l.born.letters ? now.letters === l.born.letters : this.grew(id, l.html))) continue
      this.owed.delete(id); this.gone.delete(id); this.gone.set(id, l)
    }
    this.held.clear()
    for (const [id, was] of this.gone) {
      const l = { ...was } // (of its own each time: what waits for an earlier answer is void)
      const text = this.view.text(id)
      if (text === undefined) continue
      this.gone.delete(id)
      this.carry(id, l, text)
      if (text === l.html) continue
      // is every letter of mine in it, each in its place?
      const all = (x: string): boolean => {
        if (l.whole) return !l.html || holds(l.html, x)
        // a run of mine, in one piece and as whole a word as it was: a "⟨1⟩" is not there because a "⟨10⟩" is
        const now = tokenize(x), at = new Map(kept(l, now).map((k, i) => [k, i])), had = l.toks.filter((k) => !k.d), own = had.map((k) => this.mine(k.id.split('.')[1]))
        const start = (toks: readonly string[], i: number): number => toks.slice(0, i).reduce((n, t) => n + t.length, 0)
        for (let i = 0; i < had.length; i++) {
          if (!own[i]) continue
          let j = i, run = ''
          for (; j < had.length && own[j]; j++) { if (at.get(had[j].id) !== (at.get(had[i].id) ?? NaN) + j - i) return false; run += had[j].t }
          if (wholeAt(run, l.html, start(had.map((k) => k.t), i)) && !wholeAt(run, x, start(now, at.get(had[i].id)!))) return false
          i = j
        }
        return true
      }
      const put = (): boolean => {
        const now = this.view.text(id)
        // (by then somebody may have typed in it, or another window of mine has done it)
        if (now === undefined || (now !== text && all(now))) return false
        this.view.put(id, this.view.rebase(text, now, l.html))
        return true
      }
      if (lacksMine(l, (a) => a === this.actor, text)) out.now.push(put)
      else if (lacksMine(l, this.mine, text)) {
        const turn = (): boolean => {
          if (this.owed.get(id) !== l) return false
          this.owed.delete(id); this.turns.delete(id)
          return put()
        }
        this.owed.set(id, l); this.turns.set(id, turn); out.later.push(turn)
      }
      else if (!all(text)) out.lost.push({ node: id, html: l.html, letters: l.toks.filter((k) => !k.d).map((k) => ({ t: k.t, mine: this.mine(k.id.split('.')[1]) })) })
    }
    while (this.gone.size > MOST) this.gone.delete(this.gone.keys().next().value!)
    return out
  }
}
