// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Where a place in the text goes when somebody else edits the document.
//
// A cursor is a number of characters into a block, and that number is wrong the
// moment a peer types before it. Comparing the text before and after cannot put
// it right for certain: "aa" that became "aaa" does not say which letter is new,
// and a cursor on the wrong side of it splits the word being typed. The sync
// engine does know. Every letter it has seen edited carries an id (crdt.ts,
// TxtTok), so a place is held by THE LETTER IT FOLLOWS, and looked up again.
//
//   captureView()  before the change: the document's blocks, and the letters of
//                  the blocks somebody is standing in
//   follow()       after it: a RemoteChange, which maps any old place to its new one
//
// It also follows text that moved to another block. A peer's Enter in the middle
// of my paragraph deletes the second half and inserts a new block holding it; a
// peer's Backspace does the reverse. Nothing on the wire says "split" or "join",
// so both are recognised by the words having turned up elsewhere. Letters I had
// typed that the peer had not seen yet stay behind in either case: `strays` finds
// them, and the editor moves them to where the rest went.
//
// DOM-free on purpose: scripts/test-type-follow.ts drives it in node.

import { tokenize, contentHash, type SyncEngine } from '../../kernel/src/sync/crdt.ts';
import type { Block, TypeDoc } from './model.ts';
import { normalize, type Mark } from './inline.ts';

/** A place in the document: `at` characters into block `id`. */
export interface Pos { id: string; at: number }
type Engine = Pick<SyncEngine, 'txt' | 'actor' | 'births' | 'tombs'>;

/** Doc-level fields that are large and never change what a paragraph looks like,
 *  or that never sync: not compared (see RemoteChange.fields). */
const UNWATCHED = new Set(['body', 'assets', 'blobs', 'collab', 'revisions', 'historySalt', 'modified', 'docId', 'format']);

const isChange = (m: Mark): boolean => m.t === 'ins' || m.t === 'del';
const over = (list: Mark[], i: number): Mark[] => list.filter(m => m.from <= i && i < m.to);

/** The visible letters of one block: id, text, and the offset each one ends at. */
interface Letters { ids: string[]; text: string[]; end: number[] }

export interface View {
  order: string[];
  json: Map<string, string>;
  fields: Map<string, string>;
  letters: Map<string, Letters | null>;
}

function lettersOf(engine: Engine | undefined, id: string, text: string): Letters | null {
  const st = engine?.txt[id];
  if (!st) return null;
  const out: Letters = { ids: [], text: [], end: [] };
  let n = 0;
  for (const tok of st.toks) {
    if (tok.d) continue;
    n += tok.t.length;
    out.ids.push(tok.id); out.text.push(tok.t); out.end.push(n);
  }
  return out.text.join('') === text ? out : null;
}

/** The document as it is, before a remote change. `near` names the blocks whose
 *  places must be exact: the cursor's, and any other place being held. */
export function captureView(doc: TypeDoc, engine: Engine | undefined, near: Iterable<string>): View {
  const v: View = { order: [], json: new Map(), fields: new Map(), letters: new Map() };
  for (const b of doc.body) { v.order.push(b.id); v.json.set(b.id, JSON.stringify(b)); }
  for (const [k, x] of Object.entries(doc)) if (!UNWATCHED.has(k)) v.fields.set(k, JSON.stringify(x) ?? '');
  const body = new Map(doc.body.map(b => [b.id, b]));
  for (const id of near) {
    const b = body.get(id);
    if (b) v.letters.set(id, lettersOf(engine, id, b.text));
  }
  return v;
}

/** The one stretch in which two texts differ. */
export function span(a: string, b: string): { head: number; was: number; now: number } {
  let head = 0;
  const min = Math.min(a.length, b.length);
  while (head < min && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < min - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  return { head, was: a.length - tail, now: b.length - tail };
}

interface Edit { from: number; to: number; text: string }
/** More changed letters than this between two texts and they are compared as one stretch. */
const MAX_EDITS = 400;

/**
 * What turns `a` into `b`, as separate edits in order: [from, to) of `a` replaced by
 * `text`. The shortest such list (Myers), so a change at both ends of a paragraph
 * is two small edits and leaves the words between them alone.
 */
export function edits(a: string, b: string): Edit[] {
  const s = span(a, b);
  if (s.was === s.head && s.now === s.head) return [];
  const whole = [{ from: s.head, to: s.was, text: b.slice(s.head, s.now) }];
  const n = s.was - s.head, m = s.now - s.head;
  if (!n || !m) return whole;
  const x0 = s.head, trail: Int32Array[] = [];
  const max = Math.min(n + m, MAX_EDITS), v = new Int32Array(2 * max + 3), mid = max + 1;
  let d = 0, found = false;
  for (; d <= max && !found; d++) {
    trail.push(v.slice(mid - d - 1, mid + d + 2));
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[mid + k - 1] < v[mid + k + 1]) ? v[mid + k + 1] : v[mid + k - 1] + 1;
      while (x < n && x - k < m && a[x0 + x] === b[x0 + x - k]) x++;
      v[mid + k] = x;
      if (x >= n && x - k >= m) { found = true; break; }
    }
  }
  if (!found) return whole;
  const out: Edit[] = [];
  let x = n, y = m;
  for (let e = d - 1; e > 0; e--) {
    const row = trail[e], at = (k: number) => row[k + e + 1], k = x - y;
    const down = k === -e || (k !== e && at(k - 1) < at(k + 1));
    const px = at(down ? k + 1 : k - 1), py = px - (down ? k + 1 : k - 1);
    const one: Edit = down ? { from: x0 + px, to: x0 + px, text: b[x0 + py] } : { from: x0 + px, to: x0 + px + 1, text: '' };
    const last = out[out.length - 1];
    if (last && last.from === one.to) { last.from = one.from; last.text = one.text + last.text; } else out.push(one);
    x = px; y = py;
  }
  return out.reverse();
}

/** `at` in text `a`, moved to text `b`, by comparing the two: a place stays behind the
 *  letter it follows. The `start` of a selection goes with the letter after it, past
 *  what was put before that one. */
export function shift(a: string, b: string, at: number, start = false): number {
  return along(edits(a, b), at, start);
}
/** The same by a list made before, for a text with many places in it. */
function along(list: readonly Edit[], at: number, start = false): number {
  let by = 0;
  for (const e of list) {
    if (e.from > at || (e.from === at && !(start && e.to === at))) break;
    if (e.to > at) return e.from + by + (start ? e.text.length : 0);
    by += e.text.length - (e.to - e.from);
  }
  return at + by;
}

/** Of `part`, how many letters are in `whole`, in order. */
const held = (part: string, whole: string): number => part.length - edits(part, whole).reduce((n, e) => n + e.to - e.from, 0);
/** Did `part` go into `whole`, which may hold more than that? A letter or two prove nothing. */
const went = (part: string, whole: string): boolean =>
  part !== '' && (part === whole || (part.length >= 4 && held(part, whole) * 2 >= part.length));

interface Stray { from: number; into: number; text: string }
/** Where the end of a block went, when a peer split it: over the new blocks after it. */
interface Split {
  parts: { id: string; from: number }[]; text: string;
  cut: number;
  /** per letter after the cut: how much of what left comes up to it, and how many strays */
  deadAt: number[]; strayAt: number[];
  strays: Stray[];
  /** from what left the block to `text` */
  to: Edit[];
}
/** Where a removed block's words are now: `text` from `at` in block `id`. */
interface Found { id: string; at: number; text: string; to: Edit[] }
/** Where letters of mine that are missing there belong. */
export interface Missing { id: string; at: number; text: string }

/** What a person typed in a block, since they came to it. */
export interface Visit {
  id: string; since: number; text: string;
  /** what was typed on this visit before a peer moved it here: held places, since the
   *  letters went out again from their side and no longer carry my name */
  brought?: { id: string; at: number; to?: number }[];
}

export class RemoteChange {
  // The blocks are taken as they are now and not read again: the editor moves
  // letters afterwards (strays), and places are mapped from this moment.
  readonly before: View;
  readonly doc: TypeDoc;
  readonly added = new Set<string>();
  readonly removed = new Set<string>();
  /** blocks in both, whose content differs */
  readonly edited = new Set<string>();
  /** doc-level fields that differ */
  readonly fields = new Set<string>();
  /** blocks that are in both came out in another order */
  readonly moved: boolean;
  /** a place whose block is gone, and what was kept of it: set by the editor */
  readonly kept = new Map<string, { id: string; at: (at: number) => number }>();
  /** Letters after this on the engine's clock were typed a moment ago: whoever made this
   *  change had not seen them. (Earlier ones they may have; see #unseen.) */
  just = -1;
  #engine: Engine | undefined;
  #edits = new Map<string, Edit[]>();
  #found = new Map<string, Found | null>();
  #blocks = new Map<string, Block>();
  #index = new Map<string, number>();
  #old = new Map<string, Block>();
  #splits = new Map<string, Split | null>();
  #ends = new Map<string, Map<string, number> | null>();

  constructor(before: View, doc: TypeDoc, engine?: Engine) {
    this.before = before; this.doc = doc; this.#engine = engine;
    doc.body.forEach((b, i) => {
      this.#blocks.set(b.id, b); this.#index.set(b.id, i);
      const was = before.json.get(b.id);
      if (was === undefined) this.added.add(b.id);
      else if (was !== JSON.stringify(b)) this.edited.add(b.id);
    });
    for (const id of before.order) if (!this.#blocks.has(id)) this.removed.add(id);
    const stay = before.order.filter(id => !this.removed.has(id));
    const now = doc.body.filter(b => !this.added.has(b.id));
    this.moved = now.some((b, i) => b.id !== stay[i]);
    for (const [k, x] of Object.entries(doc)) if (!UNWATCHED.has(k) && before.fields.get(k) !== (JSON.stringify(x) ?? '')) this.fields.add(k);
    for (const k of before.fields.keys()) if (!(k in doc)) this.fields.add(k);
  }

  /** A block as it was. */
  was(id: string): Block | undefined {
    const j = this.before.json.get(id);
    if (j === undefined) return undefined;
    let b = this.#old.get(id);
    if (!b) this.#old.set(id, b = JSON.parse(j) as Block);
    return b;
  }

  /** The letters of a block as it was. Text nobody had edited had no ids until this
   *  very change; it then has the ones every copy derives from the text itself. */
  #letters(id: string): Letters | null {
    const l = this.before.letters.get(id);
    if (l) return l;
    if (this.#seeds.has(id)) return this.#seeds.get(id)!;
    const out = this.#seeded(id, l);
    this.#seeds.set(id, out);
    return out;
  }
  #seeds = new Map<string, Letters | null>();
  #seeded(id: string, l: Letters | null | undefined): Letters | null {
    const st = this.#engine?.txt[id], text = this.was(id)?.text;
    if (l === undefined || !st || text === undefined || st.sd[1] !== contentHash(text)) return null;
    const out: Letters = { ids: [], text: [], end: [] };
    let n = 0;
    tokenize(text).forEach((t, i) => { n += t.length; out.ids.push(`s${st.sd[0]}.${st.sd[1]}.${i}`); out.text.push(t); out.end.push(n); });
    return out;
  }

  /** Where each letter still in the block ends now, by id. */
  #now(id: string): Map<string, number> | null {
    let m = this.#ends.get(id);
    if (m !== undefined) return m;
    const b = this.#blocks.get(id), l = b ? lettersOf(this.#engine, id, b.text) : null;
    m = l ? new Map(l.ids.map((x, i) => [x, l.end[i]])) : null;
    this.#ends.set(id, m);
    return m;
  }

  /**
   * The same place inside the same block. Letters that are still there say it exactly.
   * But an older copy sends two edits made in one paragraph within a moment as one,
   * with all that lies between deleted and written again, and so does this one when
   * they are a great many (crdt.ts diffText): the same words, new ids. So a stretch
   * without its ids is compared with what stands there now.
   */
  #within(id: string, at: number, start = false): number {
    const was = this.was(id)!.text, now = this.#blocks.get(id)!.text;
    if (was === now) return at;
    const l = this.#letters(id), m = l && this.#now(id);
    if (!l || !m) return along(this.#cached(`${id}`, () => edits(was, now)), at, start);
    // the nearest letters on either side that are still there, and the text between them
    const near = this.#neighbours(id, l, m);
    let i = 0, hiI = l.end.length;                           // the letter the place is before, or in
    while (i < hiI) { const mid = (i + hiI) >> 1; if (l.end[mid] > at) hiI = mid; else i = mid + 1; }
    const a = i > 0 ? near.left[i - 1] : -1, b = i < l.ids.length ? near.right[i] : l.ids.length;
    const from = a < 0 ? 0 : l.end[a], to = b < l.ids.length ? l.end[b] - l.text[b].length : was.length;
    const lo = a < 0 ? 0 : m.get(l.ids[a])!, hi = b < l.ids.length ? m.get(l.ids[b])! - l.text[b].length : now.length;
    if (from === to) return at > from ? hi + at - from : start ? hi : lo;      // nothing went: beside a letter, or inside one
    if (hi < lo) return lo;
    const list = this.#cached(`${id}:${from}:${lo}`, () => edits(was.slice(from, to), now.slice(lo, hi)));
    return lo + along(list, at - from, start);
  }

  /** For each letter, the nearest one up to it, and from it on, that is still there.
   *  Once for a block: a held page asks about every letter in it. */
  #neighbours(id: string, l: Letters, m: Map<string, number>): { left: Int32Array; right: Int32Array } {
    let out = this.#beside.get(id);
    if (!out) {
      const n = l.ids.length, left = new Int32Array(n), right = new Int32Array(n);
      for (let i = 0, at = -1; i < n; i++) { if (m.has(l.ids[i])) at = i; left[i] = at; }
      for (let i = n - 1, at = n; i >= 0; i--) { if (m.has(l.ids[i])) at = i; right[i] = at; }
      this.#beside.set(id, out = { left, right });
    }
    return out;
  }
  #beside = new Map<string, { left: Int32Array; right: Int32Array }>();

  #cached(key: string, make: () => Edit[]): Edit[] {
    let l = this.#edits.get(key);
    if (!l) this.#edits.set(key, l = make());
    return l;
  }

  /** A letter of mine that whoever did something `at` their clock had not seen. */
  #unseen(token: string, at: number | undefined): boolean {
    if (!this.#mine(token)) return false;
    const l = parseInt(token, 10);                           // had they seen it, their clock would be past it
    return l > this.just || (at !== undefined && l >= at);
  }

  /**
   * Did a peer split this block: is everything after some letter of it now in new blocks
   * right behind it? Everything but letters of mine they had not seen. Where other
   * text stayed as well, they moved a sentence out, and the rest is not to follow it.
   */
  #split(id: string): Split | null {
    let s = this.#splits.get(id);
    if (s !== undefined) return s;
    s = null;
    const b = this.#blocks.get(id), was = this.was(id);
    if (b && was && this.edited.has(id)) {
      const parts: Split['parts'] = [];
      let text = '';
      for (let i = this.#index.get(id)! + 1; i < this.doc.body.length && this.added.has(this.doc.body[i].id); i++) {
        parts.push({ id: this.doc.body[i].id, from: text.length });
        text += this.doc.body[i].text;
      }
      const l = parts.length ? this.#letters(id) : null, m = l && this.#now(id);
      const out = { parts, text, cut: 0, deadAt: [] as number[], strayAt: [] as number[], strays: [] as Stray[] };
      let dead = '', whole = parts.length > 0;
      if (l && m) {
        // from the first letter that is gone after all that stayed: they may have mended something further up
        const born = this.#engine?.births[parts[0]?.id]?.[0], still = (i: number) => m.has(l.ids[i]);
        let cut = l.ids.length;
        while (cut > 0 && (!still(cut - 1) || this.#unseen(l.ids[cut - 1], born))) cut--;
        while (cut < l.ids.length && still(cut)) cut++;
        whole &&= cut < l.ids.length;
        out.cut = cut > 0 ? l.end[cut - 1] : 0;
        for (let i = cut, mine = 0; whole && i < l.ids.length; i++) {
          const e = m.get(l.ids[i]), len = l.text[i].length;
          if (e === undefined) dead += l.text[i];
          else if (this.#unseen(l.ids[i], born)) {
            const last = out.strays[out.strays.length - 1];
            if (last && last.into === dead.length && last.from + last.text.length === e - len) last.text += l.text[i];
            else out.strays.push({ from: e - len, into: dead.length, text: l.text[i] });
            mine += len;
          } else whole = false;
          for (let k = 0; k < len; k++) { out.deadAt.push(dead.length); out.strayAt.push(mine); }
        }
      } else if (whole) {
        const d = span(was.text, b.text);
        whole = d.was === was.text.length && d.now === d.head;
        dead = was.text.slice(d.head);
        out.cut = d.head;
        for (let i = 1; i <= dead.length; i++) { out.deadAt.push(i); out.strayAt.push(0); }
      }
      // new paragraphs of theirs may stand after the ones my text went to
      while (whole && parts.length > 1 && held(dead, text.slice(0, parts[parts.length - 1].from)) === held(dead, text)) text = text.slice(0, parts.pop()!.from);
      if (whole && went(dead, text)) s = { ...out, text, to: edits(dead, text) };
    }
    this.#splits.set(id, s);
    return s;
  }

  /** A place in the text that left: which of the new blocks, and where in it. */
  #part(s: Split, at: number, start = false): Pos {
    let i = s.parts.length - 1;
    while (i > 0 && (start ? s.parts[i].from > at : s.parts[i].from >= at)) i--;
    return { id: s.parts[i].id, at: at - s.parts[i].from };
  }

  #mine(token: string): boolean {
    return token.split('.')[1] === this.#engine?.actor && !token.startsWith('s');
  }

  /** Letters of mine a peer's split left behind: take `text` out of `block` at
   *  `from`, and put it into `into` at `at`. In order; offsets are as things stand now. */
  strays(id: string): { block: string; from: number; into: string; at: number; text: string }[] {
    const s = this.#split(id);
    return !s ? [] : s.strays.map(x => { const p = this.#part(s, along(s.to, x.into)); return { block: id, from: x.from, into: p.id, at: p.at, text: x.text }; });
  }

  /**
   * Where the words of a removed block are, if they are still in the document: joined
   * onto the block before (however many went that way at once), pulled in by a
   * deletion that ran over several, moved into another paragraph, put back by an undo.
   * Asked before anything is called lost, or it would be written twice.
   */
  found(id: string): Found | null {
    let f = this.#found.get(id);
    if (f !== undefined) return f;
    f = null;
    const text = this.removed.has(id) ? this.was(id)!.text : '';
    if (text) {
      const k = Math.min(8, text.length), grams = new Map<string, number>();
      for (let i = text.length - k; i >= 0; i--) grams.set(text.slice(i, i + k), i);
      let best = 0;
      for (const b of this.doc.body) {
        if (!this.added.has(b.id) && !this.edited.has(b.id)) continue;
        const was = this.was(b.id)?.text;
        // what is new in it, as one stretch; for one that is new, all
        const d = was === undefined ? null : span(was, b.text);
        for (const e of [{ text: d ? b.text.slice(d.head, d.now) : b.text }]) {
          const start = d ? d.head : 0;
          for (let i = 0; i + k <= e.text.length; i++) {
            const at = grams.get(e.text.slice(i, i + k));
            if (at === undefined) continue;
            let n = k;
            while (at + n < text.length && e.text[i + n] === text[at + n]) n++;
            if (n > best && n * 2 >= Math.min(text.length, e.text.length)) {
              best = n;
              // up to as much before the stretch as the block had there
              const lead = Math.min(i, at), part = e.text.slice(i - lead);
              f = { id: b.id, at: start + i - lead, text: part, to: edits(text, part) };
            }
            i += n - k;
          }
        }
      }
    }
    this.#found.set(id, f);
    return f;
  }

  /**
   * How much of the old text's [from, to) is somewhere in what changed, and where it
   * ends: looked for with the few letters before it, for a word of mine can stand in
   * the text twice, and one letter always does. A paragraph joined and split again at
   * once has its words in two blocks, and what is not in the one is in the other.
   */
  #present(was: string, from: number, to: number): { n: number; id: string; at: number } | null {
    const lead = was.slice(Math.max(0, from - 6), from);
    for (let n = to - from; n > 0; n--) for (const by of [lead, '']) {
      // without the letters before it (a third person may have typed there), only a
      // stretch long enough to be mine and no other
      const look = by + was.slice(from, from + n);
      if (look.length < (by ? 4 : 6)) continue;
      for (const b of this.doc.body) {
        if (!this.added.has(b.id) && !this.edited.has(b.id)) continue;
        const at = b.text.indexOf(look);
        if (at >= 0) return { n, id: b.id, at: at + look.length };
      }
    }
    // with the letters after it: what stood before may have gone, or be mine and missing too
    const look = was.slice(from, Math.min(was.length, to + 6));
    if (look.length >= 4) for (const b of this.doc.body) {
      const at = this.added.has(b.id) || this.edited.has(b.id) ? b.text.indexOf(look) : -1;
      if (at >= 0) return { n: to - from, id: b.id, at: at + to - from };
    }
    return null;
  }

  /** Letters of mine that did not go along, with where they belong; offsets as things
   *  stand now. Also makes map() count them, for when they are put there. */
  missing(visit: Visit): Missing[] {
    const f = this.found(visit.id), was = this.was(visit.id)?.text;
    if (!f || was === undefined) return [];
    const runs: [number, number][] = [], out: Missing[] = [];
    for (const [a, b] of this.typed(visit, true)) for (const e of f.to) {
      const from = Math.max(a, e.from), to = Math.min(b, e.to);
      if (to <= from) continue;
      const p = this.#present(was, from, to);
      if (p) { if (p.n < to - from) out.push({ id: p.id, at: p.at, text: was.slice(from + p.n, to) }); continue; }
      runs.push([from, to]);
      out.push({ id: f.id, at: f.at + along(f.to, from), text: was.slice(from, to) });
    }
    if (runs.length) this.kept.set(visit.id, { id: f.id, at: n => f.at + along(f.to, n) + runs.reduce((sum, [a, b]) => sum + Math.max(0, Math.min(b, n) - a), 0) });
    return out;
  }

  /** Of what I typed in a paragraph that is gone, the stretches that are nowhere now. */
  nowhere(visit: Visit): [number, number][] {
    const was = this.was(visit.id)?.text ?? '';
    return this.typed(visit).flatMap(([a, b]) => { const p = this.#present(was, a, b); return !p ? [[a, b] as [number, number]] : p.n < b - a ? [[a + p.n, b] as [number, number]] : []; });
  }

  /**
   * What `visit` typed in its block, that the block's removal took: [from, to) of
   * the old text. Only what was typed since the cursor came to it, so an old
   * paragraph of mine that somebody deletes stays deleted. Or only the letters they had
   * not seen (`unseen`), where the rest of my words are still in the document.
   */
  typed(visit: Visit, unseen = false): [number, number][] {
    const own = this.#typed(visit, unseen);
    if (unseen || !visit.brought?.length) return own;
    const all = [...own, ...visit.brought.flatMap(p => (p.id === visit.id && p.to !== undefined && p.to > p.at ? [[p.at, p.to] as [number, number]] : []))].sort((x, y) => x[0] - y[0]);
    const out: [number, number][] = [];
    for (const [from, to] of all) { const last = out[out.length - 1]; if (last && from <= last[1]) last[1] = Math.max(last[1], to); else out.push([from, to]); }
    return out;
  }
  #typed(visit: Visit, unseen: boolean): [number, number][] {
    const l = this.#letters(visit.id), was = this.was(visit.id);
    if (!was) return [];
    // A block made on this visit went out with its first letters in it, before any had an id.
    const birth = this.#engine?.births[visit.id];
    const fresh = birth?.[1] === this.#engine?.actor && (birth?.[0] ?? 0) > visit.since;
    const d = span(visit.text, was.text);
    if (!l) return !unseen && fresh && d.now > d.head ? [[d.head, d.now]] : [];
    const out: [number, number][] = [];
    l.ids.forEach((id, i) => {
      const from = l.end[i] - l.text[i].length;
      const mine = unseen ? this.#unseen(id, this.#engine?.tombs[visit.id]?.[0]) : this.#mine(id) ? parseInt(id, 10) > visit.since : fresh && id.startsWith('s') && from >= d.head && from < d.now;
      if (!mine) return;
      const last = out[out.length - 1];
      if (last && last[1] === from) last[1] = l.end[i]; else out.push([from, l.end[i]]);
    });
    return out;
  }

  /** A place in a block that went to pieces (joined and split at once): after the same
   *  few letters, or before them, wherever those are now. */
  #byWords(p: Pos): Pos | null {
    const was = this.was(p.id)?.text ?? '';
    for (const n of [24, 16, 10, 6, 4]) {
      const left = p.at >= n ? was.slice(p.at - n, p.at) : '', right = p.at + n <= was.length ? was.slice(p.at, p.at + n) : '';
      for (const b of this.doc.body) {
        if (!this.added.has(b.id) && !this.edited.has(b.id)) continue;
        const l = left ? b.text.indexOf(left) : -1;
        if (l >= 0) return { id: b.id, at: l + n };
        const r = right ? b.text.indexOf(right) : -1;
        if (r >= 0) return { id: b.id, at: r };
      }
    }
    return null;
  }

  /**
   * Letters I had just moved out of `block` (strays), when a peer joined that block
   * somewhere with them still in it: they stand in the text twice. Where the second is.
   */
  twice(block: string, text: string): Pos | null {
    if (!this.removed.has(block)) return null;
    const rest = this.was(block)!.text;
    for (const id of this.edited) {
      let by = 0;
      for (const e of this.#cached(id, () => edits(this.was(id)!.text, this.#blocks.get(id)!.text))) {
        const at = e.text.indexOf(text), start = e.from + by;
        if (at >= 0 && e.text.slice(0, at) + e.text.slice(at + text.length) === rest) return { id, at: start + at };
        by += e.text.length - (e.to - e.from);
      }
    }
    return null;
  }

  /** Where a place is now. A cursor stays behind the letter it follows; the start of
   *  a selection (`start`) stays before the letter it begins with. */
  map(p: Pos, start = false): Pos {
    if (this.before.json.get(p.id) === undefined) return p;      // not a place in what was
    if (this.#blocks.has(p.id)) {
      if (!this.edited.has(p.id)) return p;
      const s = this.#split(p.id);
      if (s && p.at > s.cut) {
        const k = Math.min(p.at - s.cut, s.deadAt.length) - 1, to = this.#part(s, along(s.to, s.deadAt[k]));
        // strays before it that went to the same block
        const by = s.strays.reduce((n, x) => (this.#part(s, along(s.to, x.into)).id === to.id ? n + x.text.length : n), 0);
        return { id: to.id, at: to.at + Math.min(by, s.strayAt[k]) };
      }
      if (s && start && p.at === s.cut) return this.#part(s, along(s.to, 0, true), true);
      return { id: p.id, at: this.#within(p.id, p.at, start) };
    }
    const kept = this.kept.get(p.id);
    if (kept) return { id: kept.id, at: kept.at(p.at) };
    const f = this.found(p.id);
    if (f) return { id: f.id, at: f.at + along(f.to, p.at, start) };
    const near = this.#byWords(p);
    if (near) return near;
    // gone: the end of the nearest block before it that is still there, else the first after
    const i = this.before.order.indexOf(p.id);
    for (let k = i - 1; k >= 0; k--) {
      const b = this.#blocks.get(this.before.order[k]);
      if (b) return { id: b.id, at: b.text.length };
    }
    return { id: this.doc.body[0]?.id ?? '', at: 0 };
  }

  /**
   * The marks of a block with my own suggestions put right, or null when they are.
   *
   * Marks travel as one value for the whole block, counted in characters, beside a
   * text that merges letter by letter. With two people suggesting in one paragraph,
   * the later value wins, made without the letters its sender had not seen: mine lose
   * their mark, or the mark slips onto words nobody wrote. An unmarked insertion in a
   * contract is a change nobody is told about. But each copy knows its own: a letter
   * I had marked is still that letter. Both sides do this for theirs, so when they
   * stop typing both are right and neither has anything left to correct.
   *
   * Marks that change alone are somebody accepting or rejecting, which is theirs to
   * do, or such a correction made before my last letters reached them. So then only
   * letters typed just now (after `since` on the engine's clock) keep their mark.
   */
  ownMarks(id: string, mine: (m: Mark) => boolean, since = Infinity): Mark[] | null {
    const b = this.#blocks.get(id), was = this.edited.has(id) ? this.was(id) : undefined;
    if (!b || !was) return null;
    const all = b.text !== was.text, now = b.marks ?? [];
    const before = (was.marks ?? []).filter(isChange), after = now.filter(isChange);
    if (!before.length && !after.length) return null;
    const l = this.#letters(id), cur = lettersOf(this.#engine, id, b.text);
    if (!l || !cur) return null;
    const stood = new Map(l.ids.map((x, i) => [x, l.end[i] - 1]));
    const held = cur.ids.map(x => { const p = stood.get(x); return p === undefined ? undefined : over(before, p); });
    const arrived = this.#counted(cur, held, before, after, since);
    const runs: Mark[] = [], open: Mark[] = [];
    cur.ids.forEach((x, i) => {
      const to = cur.end[i], from = to - cur.text[i].length, had = held[i];
      // a letter another copy typed is that copy's to mark, also when we share a name
      const theirs = !x.startsWith('s') && !this.#mine(x);
      const known = had && !theirs && (all || this.#fresh(x, since));
      let marks = known ? [...arrived[i].filter(m => !mine(m)), ...had.filter(mine)] : arrived[i];
      // a letter is inserted by one person: theirs does not cover mine
      if (marks.some(m => m.t === 'ins' && mine(m))) marks = marks.filter(m => m.t !== 'ins' || mine(m));
      for (const m of marks) {
        const last = open.find(r => r.to === from && r.t === m.t && r.at === m.at && r.by === m.by);
        if (last) last.to = to;
        else { const r = { ...m, from, to }; runs.push(r); open.push(r); }
      }
      for (let k = open.length - 1; k >= 0; k--) if (open[k].to < to) open.splice(k, 1);
    });
    const out = normalize([...now.filter(m => !isChange(m)), ...runs], b.text.length);
    // a different time on the same mark is not worth sending, and both sides would
    const said = (list: Mark[]) => JSON.stringify(normalize(list.map(m => ({ ...m, at: undefined })), b.text.length));
    return said(out) === said(now) ? null : out;
  }

  #fresh(x: string, since: number): boolean { return this.#mine(x) && parseInt(x, 10) > since; }

  /**
   * Which marks each letter was given by the marks that arrived.
   *
   * They are counted in characters of the text their SENDER had, and that may lack the
   * last letters I typed: read against my text they sit that many characters early, on
   * words nobody wrote. Taken for true once, such a mark is defended and sent back, and
   * both copies keep it. So try them without my last letter, my last two, and so on, and
   * believe the reading that changes least on the letters that were here before. (Somebody
   * accepting a suggestion changes it in every reading, and least in the right one.)
   */
  #counted(cur: Letters, held: (Mark[] | undefined)[], was: Mark[], now: Mark[], since: number): Mark[][] {
    // not new marks at all: the ones there were, and letters came
    if (JSON.stringify(was) === JSON.stringify(now)) return held.map(m => m ?? []);
    const fresh = cur.ids.filter(x => this.#fresh(x, since)).sort((a, b) => parseInt(b, 10) - parseInt(a, 10));
    const skip = new Set(fresh), unseen = new Set<string>(), key = (list: Mark[]) => list.map(m => `${m.t} ${m.by}`).sort().join();
    const keys = held.map((m, i) => (m && !skip.has(cur.ids[i]) ? key(m) : undefined));
    const young = cur.ids.map(x => !x.startsWith('s') && !this.#mine(x) && parseInt(x, 10) > since);
    let best: Mark[][] = [], least = Infinity;
    for (let k = 0; ; k++) {
      let pos = 0, off = 0;
      const got = cur.ids.map((x, i) => {
        if (unseen.has(x)) return [];
        pos += cur.text[i].length;
        const m = over(now, pos - 1);
        // one of theirs, typed just now, may have come before its mark did
        if (keys[i] !== undefined && key(m) !== keys[i] && !(young[i] && !keys[i])) off++;
        return m;
      });
      if (off < least) { least = off; best = got; }
      if (!least || k === fresh.length) return best;
      unseen.add(fresh[k]);
    }
  }

  /** Must this block be drawn again? (A split's new half and a kept paragraph are both new to `before`.) */
  touched(id: string): boolean {
    return this.added.has(id) || this.edited.has(id) || !this.before.json.has(id);
  }

  /** A block I took out myself while correcting: places in it go where `kept` says. */
  dropped(id: string): void { this.#blocks.delete(id); this.removed.add(id); }

  /** True when a block is gone and its words did not turn up anywhere else. */
  lost(id: string): boolean { return this.removed.has(id) && !this.found(id); }
  /** And this place in it: are not even the letters around it anywhere? */
  goneFrom(p: Pos): boolean { return this.lost(p.id) && !this.#byWords(p); }
}

type Splice = (b: Block, at: number, removed: number, added: string) => Block;
const eq = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** `b` with its text made into `text`, and what counts its letters moved along. */
function retext(b: Block, text: string, splice: Splice): Block {
  let out = b;
  for (const e of edits(b.text, text).reverse()) out = splice(out, e.from, e.to - e.from, e.text);
  return out;
}

/**
 * `mine`, an earlier version of a block kept for undo, with a peer's edit made in
 * it too: the change from `was` to `now`. Undo then takes back what I did since,
 * and leaves what they did. Null when both changed the same thing, so that there is
 * no version with mine undone and theirs kept. For a step that holds the `whole`
 * document that includes writing inside words this block did not have yet: they stand
 * in another block there (I had joined two), and theirs would end up outside its sentence.
 */
export function rebase(mine: Block, was: Block, now: Block, splice: Splice, whole = false): Block | null {
  // their edits to the text, made in mine
  let out: Block = mine;
  const back = edits(was.text, mine.text);
  for (const e of edits(was.text, now.text).reverse()) {
    if (whole && back.some(x => x.from < e.from && e.from < x.to && x.to - x.from > 1)) return null;
    const from = along(back, e.from), to = Math.max(from, along(back, e.to));
    out = splice(out, from, to - from, e.text);
  }
  out = { ...out };
  const moved = retext(was, mine.text, splice), theirs = retext(now, out.text, splice);
  const get = (b: Block, k: string) => (b as unknown as Record<string, unknown>)[k];
  const only = retext(was, now.text, splice);                  // theirs, had they only typed
  for (const k of new Set([...Object.keys(was), ...Object.keys(now)])) {
    if (k === 'id' || k === 'text' || eq(get(only, k), get(now, k))) continue;
    if (!eq(get(moved, k), get(mine, k))) return null;
    const v = get(theirs, k);
    if (v === undefined) delete (out as unknown as Record<string, unknown>)[k];
    else (out as unknown as Record<string, unknown>)[k] = structuredClone(v);
  }
  return out;
}

/** The same for a field of the document. A map (comments, footnotes) goes entry by entry. */
export function rebaseField(mine: unknown, was: unknown, now: unknown): { value: unknown } | null {
  if (eq(mine, was)) return { value: structuredClone(now) };
  const map = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
  if (!map(mine) || !map(was) || !map(now)) return null;
  const out = { ...mine };
  for (const k of new Set([...Object.keys(was), ...Object.keys(now)])) {
    if (eq(was[k], now[k])) continue;
    if (!eq(mine[k], was[k])) return null;
    if (now[k] === undefined) delete out[k]; else out[k] = structuredClone(now[k]);
  }
  return { value: out };
}
