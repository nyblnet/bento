// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// People in one document, each with the app's own Store and SyncSession, on a line this file runs: what one sends the others get
// one by one in the order it was sent, late, or not at all while they are away. No timers, no relay: a seed plays the same
// again. And the record that says whether what was typed stands, kept outside the app's code (test-ownwords.ts).
import { memory } from '../../kernel/src/gridwords.ts'
const g = globalThis as Record<string, any>
/** what the app draws by lot, by a seed as well: the names of the copies decide which of two values stands */
let lot = 1
export const lots = (seed: number): void => { timers = []; beats = []; later.length = 0; lot = (seed * 48271 + 7) & 0x7fffffff }
Math.random = () => { lot = (Math.imul(lot, 1103515245) + 12345) & 0x7fffffff; return (lot >>> 4) / 2 ** 27 }
crypto.getRandomValues = ((a: Uint8Array) => { for (let i = 0; i < a.length; i++) a[i] = Math.floor(Math.random() * 256); return a }) as typeof crypto.getRandomValues
crypto.randomUUID = () => 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g, () => Math.floor(Math.random() * 16).toString(16)) as ReturnType<typeof crypto.randomUUID>
/** time in here passes when `pass` says so, and what waits for a time runs then */
let clock = Date.now(), timers: Array<{ at: number; f: () => void; id: number; who: Map<string, string[]> }> = [], ids = 0
/** …and what an app does every few seconds, where it is asked for (`App.beats`, `Net.live`) */
let beats: Array<{ ms: number; at: number; f: () => void; id: number; who: Map<string, string[]> }> = []
Date.now = () => clock
g.setTimeout = (f: () => void, ms = 0) => { timers.push({ at: clock + ms, f, id: ++ids, who: memory.stood }); return ids }
g.clearTimeout = (id: number) => { timers = timers.filter((t) => t.id !== id) }
/** how the page whose time it is looks after what it does then */
const turns = new WeakMap<object, (f: () => void) => void>()
export function pass(ms: number): void {
  for (const end = clock + ms; ;) {
    const t = timers.filter((x) => x.at <= end).sort((a, b) => a.at - b.at || a.id - b.id)[0]
    if (!t) { clock = end; return }
    timers = timers.filter((x) => x !== t); clock = Math.max(clock, t.at); memory.stood = t.who; const turn = turns.get(t.who); if (turn) turn(t.f); else t.f(); soon()
  }
}
g.window ??= { setTimeout: g.setTimeout, clearTimeout: g.clearTimeout, setInterval: (f: () => void, ms: number) => { if (app.beats) beats.push({ ms, at: clock + ms, f, id: ++ids, who: memory.stood }); return ids }, clearInterval: (id: number) => { beats = beats.filter((b) => b.id !== id) }, addEventListener() {} }
g.document ??= { hidden: false, addEventListener() {} }
g.BroadcastChannel = class { onmessage = null; postMessage() {} close() {} addEventListener() {} }
/** what the app leaves for a moment later: done after each frame and each act */
const later: Array<() => void> = []
globalThis.queueMicrotask = (f) => { later.push(f) }
export const soon = (): void => { while (later.length) later.shift()!() }
/** what the app says went wrong inside */
export const errors: string[] = []
console.error = (...a: unknown[]) => { errors.push(a.map(String).join(' ').slice(0, 300)) }
const { register } = await import('node:module')
register('./ts-resolve-hooks.mjs', import.meta.url)

/** What an app says of itself (own-people.ts: spaces, own-deck.ts: slides). */
export interface App {
  Store: any; Session: any; wordsOf: (letters: any[]) => string[]
  /** every place with an id, and what it has in it */
  nodes(doc: any): Map<string, string>
  /** every value somebody types words in, once */
  says(doc: any): unknown[]
  /** what is a word there: a value's key */
  typed(key: string): boolean
  /** the texts that merge letter by letter, by id */
  lines(doc: any): Array<[id: string, text: string]>
  /** time goes on between the acts, and who is there gives a sign every few seconds: it matters who was there when */
  beats?: boolean
  /** what is being typed is an edit now */
  endRun(store: any): void
  /** the same of an earlier release, for whoever has that (`Person.old`) */
  old?: { Store: any; Session: any }
  /** a place that goes with words in it is told of by the page: another rig looks at that */
  pageTells: boolean
  /** a sign somebody types by itself is a word, too: each of these once in a life */
  signs?: readonly string[]
  /** what a person is told, as text */
  told?(said: any): string
  /** what the session says of places that went, if it does */
  hook?(p: Person): void
}
let app: App
export const use = (a: App): void => { app = a; signs = new Set(a.signs) }
let signs = new Set<string>()

const C = <T>(v: T): T => JSON.parse(JSON.stringify(v))
/** The words of a space, each there once. Either a number between two signs, which is a part of no other, wherever it is put; or
 *  such as people write, many of them a part of others ("7" and "17", "No" and "Not decided", "Ann" and "Anna"), always with a
 *  space around them. No one of these is a whole word of another, or nobody could say which of the two stands somewhere. */
const TENS = ['7', '8', '9'], MORE = TENS.flatMap((a) => ['17', ...TENS].map((b) => a + b)), PLAIN = [...new Set([...TENS, '17', '18', '19', '70', '80', '90', ...MORE, ...MORE.map((x) => `1${x}`).filter((x) => x.length < 4),
  ...'No Nor Nora Norah North Northern Nothing Ann Anna Annas Annabel Anne Annex Yes Yesterday Mai Maier Maiers Über Überall Plan Planet Planets ok okay book books bookshop bookshops in inn inner dinner rain train trains art part parts party'.split(' '), 'Not decided'])]
const plain = new Set(PLAIN)
/** those words in a text: whole ones */
export const find = (text: string): string[] => (text.match(/⟨\d+⟩|Not decided(?![A-Za-zÄÖÜäöüß0-9])|[A-Za-zÄÖÜäöüß0-9]+/g) ?? []).filter((w) => w[0] === '⟨' || plain.has(w)).concat(signs.size ? [...text].filter((c) => signs.has(c)) : [])
/** …and in what a person is told, or in what stands there: it may be a value as it is stored */
export const read = (mine: unknown): string[] => find(app.told?.({ mine: mine ?? '' }) ?? String(mine ?? ''))
/** …and in letters somebody is shown: of "⟨11⟩⟨1⟩" beside a "⟨1⟩" they may be "11⟩⟨1", whose signs are whose nobody can say */
export const seen = (text: string): string[] => [...new Set([...find(text), ...(text.match(/\d+/g) ?? []).map((n) => `⟨${n}⟩`)])]
/** a life's words, in an order of its own; `alone`: those between signs. `of`: one that `of` is a part of, or that is a part of `of`,
 *  if one is left: what is there when somebody types a letter more, or takes one away */
export function words(alone: boolean, rnd: (n: number) => number): (of?: string, longer?: boolean) => string {
  const l = PLAIN.slice()
  let n = 0
  return (of, longer) => {
    const near = of && !alone ? l.filter((w) => w.includes(of) || (!longer && of.includes(w))) : []
    const w = alone || !l.length ? `⟨${++n}⟩` : near.length ? near[rnd(near.length)] : l[rnd(l.length)]
    if (l.includes(w)) l.splice(l.indexOf(w), 1)
    return w
  }
}
/** `was`, a whole word in `text`, is `w` now */
export const swap = (text: string, was: string, w: string): string => text.replace(new RegExp(`(?<![A-Za-zÄÖÜäöüß0-9])${was}(?![A-Za-zÄÖÜäöüß0-9])`), w)

let held = new Map<string, string>()
/** Each has a browser of their own, with a storage of its own. */
export function browsers(): void {
  g.ownStores = true
  g.localStorage = g.window.localStorage = { getItem: (k: string) => held.get(k) ?? null, setItem: (k: string, v: string) => { held.set(k, String(v)) }, removeItem: (k: string) => { held.delete(k) }, key: () => null, length: 0 }
}

export class Person {
  /** has a copy of an earlier release */
  old = false
  store: any; session: any; name: string; net: Net; away = false; told: any[] = []; gone = new Set<string>(); send: ((f: any) => void) | null = null
  constructor(net: Net, name: string, file: any, old = false) { this.net = net; this.name = name; this.old = old && !!app.old; this.open(file) }
  stood = new Map<string, string[]>()
  /** what their browser keeps */
  kept = new Map<string, string>()
  /** what the app does now it does on this person's page: what a page remembers is theirs */
  /** is that place there? */
  has(node: string): boolean { return this.nodes().has(node.split('\u001f').pop()!) }
  me(): this { memory.stood = this.stood; if (g.ownStores) held = this.kept; return this }
  open(file: any): void {
    this.stood = new Map(); this.me()
    const a = this.old ? app.old! : app
    this.store = new a.Store(C(file)); this.session = new a.Session(this.store)
    this.session.onWordsLost = (l: any[]) => { this.told.push(...l.map((x) => ({ ...x, in: this.kept }))) }
    // a line that came back without letters of theirs: the page tells them what they had written (editor.ts)
    this.session.onLettersLost = (l: any[]) => { for (const m of l) this.told.push({ mine: seen(app.wordsOf(m.letters).join(' ')).filter((w) => !find(this.nodes().get(m.node.split('\u001f')[1]) ?? '').includes(w)).join(' ') }) }
    this.session.addTransport((_: string, on: (f: any) => void) => { this.send = on; return { kind: 'line', send: (f: any) => this.net.post(this, f), close() {} } })
    app.hook?.(this)
    if (!this.old) this.honest()
  }
  /** What this page has is what it has sent or been sent: nothing is in the document that no edit says, and what it writes
   *  itself in what the engine keeps of a deleted page it has said as well. */
  private honest(): void {
    const s = this.session, kept = (): Map<string, string> => new Map(Object.entries(s.state.limbo).map(([k, v]) => [k, JSON.stringify(v)])), cast = s.broadcast.bind(s)
    let said = ''
    s.broadcast = (m: any) => { if (m.t === 'ops') said += JSON.stringify(m.ops); return cast(m) }
    // every way in which the page writes there itself: when something came, when what waits has its turn, when the file is saved
    const during = <T>(way: string, f: () => T): T => {
      const was = kept(), from = said.length, out = f()
      for (const [k, v] of kept()) if (was.has(k) && was.get(k) !== v && !said.slice(from).includes(JSON.stringify(k).slice(1, -1))) this.unsent.push(`${way} wrote in what is kept of a deleted page, and no edit says so`)
      return out
    }
    for (const [k, way] of [['putBack', 'its own mending'], ['stampInto', 'the saving of the file']]) { const f = s[k]?.bind(s); if (f) s[k] = (...a: unknown[]) => during(way, () => f(...a)) }
    turns.set(this.stood, (f) => during('what waited for its turn', f))
  }
  unsent: string[] = []
  /** (asked where nothing typed is still waiting to be sent) */
  check(when: string): void { const says = (j: string): string => { const { collab: _c, modified: _m, ...rest } = JSON.parse(j); return JSON.stringify(rest) }; if (says(this.session.shadow) !== says(JSON.stringify(this.store.doc))) this.unsent.push(`the document has something no edit says, ${when}`) }
  nodes(): Map<string, string> { return app.nodes(this.doc) }
  /** as saved now */
  file(): any { this.me(); app.endRun(this.store); const d = this.store.doc; this.session.stampInto(d); return C(d) }
  close(): void { this.me(); this.session.stop?.(); this.send = null; this.net.drop(this) }
  get doc(): any { return this.store.doc }
  body(): string { const { collab: _c, modified: _m, trail: _t, revisions: _r, ...rest } = this.store.doc; return JSON.stringify(rest, (_k, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v)) }
}

export class Net {
  people: Person[] = []
  /** as through a relay: everybody gets all that is sent in the order it was sent. Else each line has a pace of its own, and
   *  an answer may come before what it answers (two tabs of one person and the relay). */
  relay = true
  private q = new Map<string, any[]>()
  /** edits sent, in all, each counted once */
  private sent = new Set<string>()
  get edits(): number { return this.sent.size }
  post(from: Person, f: any): void {
    if (from.away || !this.people.includes(from)) return
    if (f.t === 'ops') for (const o of f.ops) this.sent.add(`${o.a} ${o.s}`)
    for (const p of this.people) if (p !== from && !p.away) { const k = `${this.relay ? '' : this.people.indexOf(from)}>${this.people.indexOf(p)}`; if (!this.q.has(k)) this.q.set(k, []); const x = C(f); this.sentAt.set(x, clock); this.q.get(k)!.push(x) }
  }
  private sentAt = new WeakMap<object, number>()
  /** So much time goes by. Who is there gives signs of life, and hears what was sent `lag` ms before. */
  live(ms: number, pick: (n: number) => number = () => 0, lag = 1500): void {
    if (!app.beats) { pass(ms); return }
    for (let t = 0; t < ms; t += 1000) {
      pass(1000)
      for (const b of beats.filter((x) => x.at <= clock)) { b.at = clock + b.ms; const p = this.people.find((x) => x.stood === b.who); if (p && !p.away) { p.me(); b.f(); soon() } }
      while (this.step(pick, lag));
    }
  }
  get waiting(): boolean { return [...this.q.values()].some((v) => v.length) }
  drop(p: Person): void { const i = this.people.indexOf(p); for (const k of [...this.q.keys()]) if (k.startsWith(`${i}>`) || k.endsWith(`>${i}`)) this.q.delete(k) }
  leave(p: Person): void { p.away = true; this.drop(p) }
  back(p: Person): void { if (app.beats) this.live(20_000); p.away = false; if (!app.beats) pass(60_000); for (const x of this.people) if (!x.away) x.me().session.hello() }
  /** One frame arrives, of a line chosen by `pick`. `lag`: only one that was sent so long ago. */
  step(pick: (n: number) => number, lag = -1): boolean {
    const l = [...this.q].filter(([, v]) => v.length && (lag < 0 || clock - (this.sentAt.get(v[0]) ?? 0) >= lag))
    if (!l.length) return false
    const [k, v] = l[pick(l.length)], p = this.people[Number(k.split('>')[1])], f = v.shift()
    const nodes = p.nodes()
    p.me().send?.(f); soon(); if (!p.old && (f.t === 'ops' || f.t === 'snap')) p.check(`after ${f.t}`); pass(5)
    // a line or a page that goes is told of by the page itself, with the words in it (test-spaces-lost-words-browser.mjs)
    const left = p.nodes()
    for (const [id, says] of nodes) if (!left.has(id)) for (const w of find(says)) p.gone.add(w)
    return true
  }
  /** All that was sent arrives, and what follows from it. */
  hear(pick: (n: number) => number): void {
    for (const p of this.people) { app.endRun(p.me().store); p.session.flush(); soon(); }
    do { while (this.step(pick)); if (app.beats) this.live(12_000, pick, 0); else pass(7000) } while (this.waiting) // (letters go in again after a turn of 1.5 s for each window)
  }
  /** Everybody is there and hears everything. How many frames that took; -1: it does not end. */
  settle(pick: (n: number) => number, most = 6000): number {
    let n = 0
    for (let r = 0; r < 3; r++) {
      if (app.beats) this.live(20_000, pick); else pass(60_000)
      for (const p of this.people) if (!p.away) { app.endRun(p.me().store); p.session.flush(); soon(); p.session.hello() }
      do { while (this.step(pick)) if (++n > most) return -1; pass(3000) } while (this.waiting)
    }
    return n
  }
}

/** Every word there is, and how often. */
export function wordsIn(doc: any): Map<string, number> {
  const n = new Map<string, number>()
  const add = (v: unknown, k = ''): void => {
    if (typeof v === 'string') { if (app.typed(k)) for (const w of find(v)) n.set(w, (n.get(w) ?? 0) + 1) } else if (v && typeof v === 'object') for (const [i, x] of Object.entries(v)) add(x, Array.isArray(v) ? k : i)
  }
  for (const v of app.says(doc)) add(v)
  return n
}

const homeOf = (doc: any, w: string): string => { for (const [id, says] of app.nodes(doc)) if (find(says).includes(w)) return id; return '' }

/**
 * The rule, told without a word of the app's: what somebody wrote is there in the end, once. Or it was taken out by somebody
 * who had it before them. Or its writer was told. Anything else is a loss.
 */
/** A file as it was saved before its note said what others had seen of it (kernel/src/ownwords.ts). */
export const earlier = (f: any): any => {
  for (const m of f.collab?.own?.marks ?? []) {
    m.length = 5
    if (m[1] === 'rows') {
      const [cells, rows, cols, out, all = []] = m[4], long = (l: any[], ...at: number[]): void => { for (const i of at) if (typeof l[i] === 'number') l[i] = all[l[i] - 1] ?? 0 }
      for (const c of cells) { long(c, 5, 9, 10); c.splice(11); if (c.length > 6) { while (c.length < 9) c.push(0); if (!c[9]) c[9] = c[5]; if (!c[10]) c.length = 10 } }
      for (const l of [...rows, ...cols]) long(l, 1)
      for (const l of out) long(l, 2)
      m[4].length = 4
    } else for (const s of m[4]) { s.splice(10); if (s.length > 5) { while (s.length < 8) s.push(0); if (!s[8]) s[8] = s[4]; if (!s[9]) s.length = 9 } }
  }
  return f
}
export class Record {
  private by = new Map<string, string>()
  private out = new Map<string, Set<string>>()
  /** …and ever did: a redo may */
  private ever = new Set<string>()
  /** the line, or the page, each word was written in */
  home = new Map<string, string>()
  wrong: string[] = []
  wrote(w: string, name: string): boolean { return this.by.get(w) === name }
  /** the browser each word was written in */
  place = new Map<string, unknown>()
  /** Words of a line somebody joined to the one above and took back. Whoever deletes and restores that one in between puts it
   *  back with them, and so they stand twice: two people who undo in one place at once. Nothing is lost. */
  joined = new Set<string>()
  /** what a word was before its writer typed letters more into it in a line */
  grown = new Map<string, { was: string; line: string }>()
  /** Every letter of it is there, in two lines: it was made of a word that came in with a join, letters were typed at that word, and
   *  the join was taken back. So the word is in its own line again, and the letters are where they were typed. */
  private split(w: string, doc: any): boolean {
    // …or it stands at another whole word with no space between: words of two people that went in again at one place
    const all = app.lines(doc).flatMap(([, x]) => x.match(/[A-Za-zÄÖÜäöüß0-9]+/g) ?? [])
    if (w[0] !== '⟨' && all.some((x: string) => [...this.by.keys()].some((y) => y !== w && (x === y + w || x === w + y)))) return true
    const { was, line } = this.grown.get(w) ?? {}, at = was && this.joined.has(was) ? w.indexOf(was) : -1
    if (!was || at < 0) return false
    const more = [w.slice(0, at), w.slice(at + was.length)].filter(Boolean), lines = app.lines(doc)
    const typed = lines.find(([id]) => id === line)?.[1].match(/[A-Za-zÄÖÜäöüß0-9]+/g) ?? []
    return more.every((m) => typed.includes(m)) && lines.some(([id, x]) => id !== line && find(x).includes(was))
  }
  /** Did somebody other than `by` take this word out, having it before them? */
  takenOut(w: string, by: string): boolean { return [...this.out.get(w) ?? []].some((x) => x !== by) }
  /** `act` of `p` is done: what appeared is theirs, what went they took out. `undo`: they may take out only their own. */
  after(p: Person, before: Map<string, number>, undo: boolean, what: string): void {
    const now = wordsIn(p.doc), there = p.nodes(), kept = (w: string): boolean => there.has(this.home.get(w)!) || !this.home.get(w)
    // put back by whoever took it out: then they did not take it out
    for (const w of now.keys()) if (!before.has(w)) { this.out.get(w)?.delete(p.name); if (!this.out.get(w)?.size) this.out.delete(w) }
    for (const w of now.keys()) if (!before.has(w) && !this.by.has(w)) { this.by.set(w, p.name); this.place.set(w, p.kept); this.home.set(w, homeOf(p.doc, w)) }
    for (const w of before.keys()) if (!now.has(w)) {
      // (one that goes with its line: the page of whoever wrote it says so)
      if (undo && kept(w) && this.by.get(w) !== p.name && !this.ever.has(`${w} ${p.name}`)) this.wrong.push(`${what} of ${p.name} took out ${w} of ${this.by.get(w)}`)
      if (!this.out.has(w)) this.out.set(w, new Set()); this.out.get(w)!.add(p.name); this.ever.add(`${w} ${p.name}`)
    }
  }
  /** `idle`: told of one that is there; `needless`: of one that somebody took out who had it before them. `back`: taken out so, and there. `with`: gone together with its line, which somebody deleted; the page says so (test-spaces-lost-words-browser.mjs) */
  end(people: Person[]): { lost: string[]; again: string[]; split: string[]; twice: string[]; told: number; idle: number; needless: number; back: number; with: number } {
    const doc = wordsIn(people[0].doc), said = new Map<string, Set<string>>()
    for (const p of people) said.set(p.name, new Set([...(said.get(p.name) ?? []), ...p.told.flatMap((l) => read(l.mine))]))
    // whoever wrote on in it, with the word before them, is told of the whole
    const told2 = new Set([...said.values()].flatMap((x) => [...x]))
    // `again`: taken out by somebody who had it before them, put back by their undo, and gone after all (docs/DECISIONS.md, known)
    const lost: string[] = [], again: string[] = [], split: string[] = [], twice: string[] = [], was = new Set([...this.ever].map((x) => x.slice(0, x.lastIndexOf(' '))))
    let told = 0, idle = 0, needless = 0, back = 0, gone = 0
    const there = app.nodes(people[0].doc)
    for (const [w, by] of this.by) {
      const n = doc.get(w) ?? 0
      if (n && this.out.has(w)) back++
      if (n > 1 && !this.joined.has(w)) twice.push(w)
      if (said.get(by)!.has(w)) { told++; if (n) idle++; else if (this.takenOut(w, by)) needless++ }
      if (!n && !this.out.has(w) && !told2.has(w) && !(app.pageTells && people.some((p) => p.gone.has(w)))) { const h = this.home.get(w)!; if (app.pageTells && h && !there.has(h)) gone++; else (this.split(w, people[0].doc) ? split : was.has(w) ? again : lost).push(`${w} of ${by}`) }
    }
    return { lost, again, split, twice, told, idle, needless, back, with: gone }
  }
}
